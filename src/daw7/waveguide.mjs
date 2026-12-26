import { clamp, lerp, midiToFreq, mulberry32, velocityToGain } from "./theory.mjs";
export class DelayLine {
  constructor(maxSamples) {
    this.buffer = new Float32Array(Math.max(16, Math.ceil(maxSamples) + 4));
    this.writeIndex = 0;
    this.length = this.buffer.length;
  }
  write(value) {
    this.buffer[this.writeIndex] = value;
    this.writeIndex = (this.writeIndex + 1) % this.length;
  }
  read(delaySamples) {
    const delay = clamp(delaySamples, 0, this.length - 2);
    let pos = this.writeIndex - 1 - delay;
    while (pos < 0) pos += this.length;
    const index = Math.floor(pos);
    const frac = pos - index;
    const a = this.buffer[index % this.length];
    const b = this.buffer[(index + 1) % this.length];
    return lerp(a, b, frac);
  }
  readAllpass(delaySamples, state) {
    const delay = clamp(delaySamples, 1, this.length - 2);
    const intDelay = Math.floor(delay);
    const frac = delay - intDelay;
    const coeff = (1 - frac) / (1 + frac);
    const delayed = this.read(intDelay);
    const output = coeff * delayed + state.value;
    state.value = delayed - coeff * output;
    return output;
  }
  clear() {
    this.buffer.fill(0);
    this.writeIndex = 0;
  }
  energy() {
    let sum = 0;
    for (const x of this.buffer) sum += x * x;
    return sum / this.length;
  }
}
export class OnePole {
  constructor() {
    this.state = 0;
    this.coeff = 0;
  }
  setLowpass(freq, sampleRate) {
    const x = Math.exp((-2 * Math.PI * clamp(freq, 10, sampleRate / 2)) / sampleRate);
    this.coeff = 1 - x;
    return this;
  }
  process(input) {
    this.state += this.coeff * (input - this.state);
    return this.state;
  }
  reset() {
    this.state = 0;
  }
}
export class DCBlocker {
  constructor(coeff = 0.995) {
    this.coeff = coeff;
    this.prevIn = 0;
    this.prevOut = 0;
  }
  process(input) {
    const out = input - this.prevIn + this.coeff * this.prevOut;
    this.prevIn = input;
    this.prevOut = out;
    return out;
  }
  reset() {
    this.prevIn = 0;
    this.prevOut = 0;
  }
}
export class Biquad {
  constructor() {
    this.b0 = 1;
    this.b1 = 0;
    this.b2 = 0;
    this.a1 = 0;
    this.a2 = 0;
    this.x1 = 0;
    this.x2 = 0;
    this.y1 = 0;
    this.y2 = 0;
  }
  setCoefficients(b0, b1, b2, a0, a1, a2) {
    this.b0 = b0 / a0;
    this.b1 = b1 / a0;
    this.b2 = b2 / a0;
    this.a1 = a1 / a0;
    this.a2 = a2 / a0;
    return this;
  }
  lowpass(freq, q, sampleRate) {
    const w = (2 * Math.PI * clamp(freq, 20, sampleRate / 2 - 10)) / sampleRate;
    const alpha = Math.sin(w) / (2 * q);
    const cos = Math.cos(w);
    return this.setCoefficients((1 - cos) / 2, 1 - cos, (1 - cos) / 2, 1 + alpha, -2 * cos, 1 - alpha);
  }
  highpass(freq, q, sampleRate) {
    const w = (2 * Math.PI * clamp(freq, 20, sampleRate / 2 - 10)) / sampleRate;
    const alpha = Math.sin(w) / (2 * q);
    const cos = Math.cos(w);
    return this.setCoefficients((1 + cos) / 2, -(1 + cos), (1 + cos) / 2, 1 + alpha, -2 * cos, 1 - alpha);
  }
  bandpass(freq, q, sampleRate) {
    const w = (2 * Math.PI * clamp(freq, 20, sampleRate / 2 - 10)) / sampleRate;
    const alpha = Math.sin(w) / (2 * q);
    const cos = Math.cos(w);
    return this.setCoefficients(alpha, 0, -alpha, 1 + alpha, -2 * cos, 1 - alpha);
  }
  peaking(freq, q, gainDb, sampleRate) {
    const w = (2 * Math.PI * clamp(freq, 20, sampleRate / 2 - 10)) / sampleRate;
    const alpha = Math.sin(w) / (2 * q);
    const cos = Math.cos(w);
    const amp = Math.pow(10, gainDb / 40);
    return this.setCoefficients(
      1 + alpha * amp, -2 * cos, 1 - alpha * amp,
      1 + alpha / amp, -2 * cos, 1 - alpha / amp,
    );
  }
  lowshelf(freq, q, gainDb, sampleRate) {
    const w = (2 * Math.PI * clamp(freq, 20, sampleRate / 2 - 10)) / sampleRate;
    const alpha = Math.sin(w) / (2 * q);
    const cos = Math.cos(w);
    const amp = Math.pow(10, gainDb / 40);
    const shelf = 2 * Math.sqrt(amp) * alpha;
    return this.setCoefficients(
      amp * (amp + 1 - (amp - 1) * cos + shelf),
      2 * amp * (amp - 1 - (amp + 1) * cos),
      amp * (amp + 1 - (amp - 1) * cos - shelf),
      amp + 1 + (amp - 1) * cos + shelf,
      -2 * (amp - 1 + (amp + 1) * cos),
      amp + 1 + (amp - 1) * cos - shelf,
    );
  }
  highshelf(freq, q, gainDb, sampleRate) {
    const w = (2 * Math.PI * clamp(freq, 20, sampleRate / 2 - 10)) / sampleRate;
    const alpha = Math.sin(w) / (2 * q);
    const cos = Math.cos(w);
    const amp = Math.pow(10, gainDb / 40);
    const shelf = 2 * Math.sqrt(amp) * alpha;
    return this.setCoefficients(
      amp * (amp + 1 + (amp - 1) * cos + shelf),
      -2 * amp * (amp - 1 + (amp + 1) * cos),
      amp * (amp + 1 + (amp - 1) * cos - shelf),
      amp + 1 - (amp - 1) * cos + shelf,
      2 * (amp - 1 - (amp + 1) * cos),
      amp + 1 - (amp - 1) * cos - shelf,
    );
  }
  process(input) {
    const out = this.b0 * input + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1;
    this.x1 = input;
    this.y2 = this.y1;
    this.y1 = out;
    return out;
  }
  reset() {
    this.x1 = 0;
    this.x2 = 0;
    this.y1 = 0;
    this.y2 = 0;
  }
}
export function processBuffer(filter, buffer) {
  const out = new Float32Array(buffer.length);
  for (let i = 0; i < buffer.length; i++) out[i] = filter.process(buffer[i]);
  return out;
}
export class LipOscillator {
  constructor(options = {}) {
    this.mass = options.mass ?? 0.012;
    this.stiffness = options.stiffness ?? 4200;
    this.damping = options.damping ?? 0.35;
    this.displacement = 0;
    this.velocity = 0;
    this.phase = options.phase ?? 0;
  }
  naturalFreq() {
    return Math.sqrt(this.stiffness / this.mass) / (2 * Math.PI);
  }
  tuneTo(freq) {
    this.stiffness = this.mass * Math.pow(2 * Math.PI * freq, 2);
    return this;
  }
  step(mouthPressure, borePressure, dt) {
    const pressureDiff = mouthPressure - borePressure;
    const aperture = Math.max(0, 0.5 + this.displacement);
    const flowForce = pressureDiff * aperture * 0.02;
    const springForce = -this.stiffness * this.displacement;
    const dampingForce = -this.damping * this.velocity * 10;
    const acceleration = (springForce + dampingForce + flowForce) / this.mass;
    this.velocity += acceleration * dt;
    this.velocity = clamp(this.velocity, -50, 50);
    this.displacement += this.velocity * dt;
    this.displacement = clamp(this.displacement, -1.2, 1.2);
    const flow = aperture * Math.sqrt(Math.abs(pressureDiff)) * Math.sign(pressureDiff || 1);
    return flow;
  }
  reset() {
    this.displacement = 0;
    this.velocity = 0;
    this.phase = 0;
  }
}
export const MUTE_PROFILES = {
  none: { label: "open", lowpassMul: 1, highpassHz: 40, gain: 1, resonanceDb: 0, resonanceHz: 1200 },
  straight: { label: "straight mute", lowpassMul: 0.55, highpassHz: 500, gain: 0.62, resonanceDb: 7, resonanceHz: 1800 },
  cup: { label: "cup mute", lowpassMul: 0.32, highpassHz: 220, gain: 0.5, resonanceDb: 3, resonanceHz: 900 },
  harmon: { label: "harmon mute", lowpassMul: 0.7, highpassHz: 900, gain: 0.45, resonanceDb: 11, resonanceHz: 2600 },
  bucket: { label: "bucket mute", lowpassMul: 0.25, highpassHz: 160, gain: 0.55, resonanceDb: 2, resonanceHz: 650 },
  plunger: { label: "plunger mute", lowpassMul: 0.45, highpassHz: 300, gain: 0.7, resonanceDb: 5, resonanceHz: 1100 },
  practice: { label: "practice mute", lowpassMul: 0.2, highpassHz: 400, gain: 0.18, resonanceDb: 4, resonanceHz: 1400 },
  derby: { label: "derby hat", lowpassMul: 0.38, highpassHz: 200, gain: 0.58, resonanceDb: 2, resonanceHz: 800 },
};
export function muteProfile(name) {
  const profile = MUTE_PROFILES[name || "none"];
  if (!profile) throw new RangeError("unknown mute: " + name);
  return profile;
}
export const ARTICULATIONS = {
  legato: { attackMs: 55, releaseMs: 90, gapRatio: 0.02, accentGain: 0.92, tongueNoise: 0.08 },
  tenuto: { attackMs: 35, releaseMs: 70, gapRatio: 0.05, accentGain: 1, tongueNoise: 0.14 },
  normal: { attackMs: 28, releaseMs: 65, gapRatio: 0.1, accentGain: 1, tongueNoise: 0.2 },
  staccato: { attackMs: 14, releaseMs: 45, gapRatio: 0.48, accentGain: 1.05, tongueNoise: 0.34 },
  staccatissimo: { attackMs: 10, releaseMs: 32, gapRatio: 0.68, accentGain: 1.1, tongueNoise: 0.42 },
  accent: { attackMs: 16, releaseMs: 70, gapRatio: 0.08, accentGain: 1.28, tongueNoise: 0.3 },
  marcato: { attackMs: 12, releaseMs: 55, gapRatio: 0.22, accentGain: 1.38, tongueNoise: 0.38 },
  sforzando: { attackMs: 9, releaseMs: 80, gapRatio: 0.04, accentGain: 1.55, tongueNoise: 0.45, decayTo: 0.55 },
  fp: { attackMs: 10, releaseMs: 80, gapRatio: 0.04, accentGain: 1.45, tongueNoise: 0.4, decayTo: 0.32 },
  swell: { attackMs: 240, releaseMs: 160, gapRatio: 0.02, accentGain: 0.95, tongueNoise: 0.03 },
  breath: { attackMs: 90, releaseMs: 120, gapRatio: 0.06, accentGain: 0.88, tongueNoise: 0.02 },
};
export function articulationProfile(name) {
  const profile = ARTICULATIONS[name || "normal"];
  if (!profile) throw new RangeError("unknown articulation: " + name);
  return profile;
}
export function articulationDuration(durationSec, articulation) {
  const profile = articulationProfile(articulation);
  return Math.max(0.03, durationSec * (1 - profile.gapRatio));
}
function smoothstep(t) {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
}
export function envelopeAt(timeSec, durationSec, articulation, velocity) {
  const profile = articulationProfile(articulation);
  const attack = profile.attackMs / 1000;
  const release = profile.releaseMs / 1000;
  const soundDur = articulationDuration(durationSec, articulation);
  if (timeSec < 0 || timeSec > durationSec) return 0;
  let level = 1;
  if (timeSec < attack) level = smoothstep(timeSec / attack);
  if (profile.decayTo !== undefined && timeSec > attack) {
    const decayTime = Math.min(0.35, soundDur * 0.5);
    const t = clamp((timeSec - attack) / decayTime, 0, 1);
    level = lerp(1, profile.decayTo, smoothstep(t));
  }
  const releaseStart = Math.max(attack, soundDur - release);
  if (timeSec > releaseStart) {
    const t = clamp((timeSec - releaseStart) / Math.max(release, 0.001), 0, 1);
    level *= 1 - smoothstep(t);
  }
  const dynamicCurve = 0.55 + 0.45 * (velocity / 127);
  return level * profile.accentGain * dynamicCurve;
}
export function pitchBendAt(timeSec, durationSec, options = {}) {
  let cents = 0;
  const bend = options.bend;
  if (bend === "fall") {
    const start = durationSec * 0.55;
    if (timeSec > start) cents -= 700 * smoothstep((timeSec - start) / Math.max(durationSec - start, 0.01));
  }
  if (bend === "doit") {
    const start = durationSec * 0.6;
    if (timeSec > start) cents += 500 * smoothstep((timeSec - start) / Math.max(durationSec - start, 0.01));
  }
  if (bend === "scoop") {
    const scoopTime = Math.min(0.18, durationSec * 0.35);
    if (timeSec < scoopTime) cents -= 180 * (1 - smoothstep(timeSec / scoopTime));
  }
  if (bend === "shake") {
    const rate = options.shakeRateHz ?? 9;
    const depth = options.shakeDepthCents ?? 85;
    const onset = smoothstep(clamp((timeSec - 0.12) / 0.2, 0, 1));
    cents += Math.sin(2 * Math.PI * rate * timeSec) * depth * onset;
  }
  if (options.vibratoDepthCents) {
    const rate = options.vibratoRateHz ?? 5.2;
    const delay = options.vibratoDelaySec ?? 0.22;
    const onset = smoothstep(clamp((timeSec - delay) / 0.35, 0, 1));
    cents += Math.sin(2 * Math.PI * rate * Math.max(0, timeSec - delay)) * options.vibratoDepthCents * onset;
  }
  return cents;
}
export class BrassVoice {
  constructor(options = {}) {
    this.sampleRate = options.sampleRate ?? 44100;
    this.brightness = options.brightness ?? 0.6;
    this.boreLengthM = options.boreLengthM ?? 1.48;
    this.bellDiameterM = options.bellDiameterM ?? 0.12;
    this.lipMass = options.lipMass ?? 0.012;
    this.feedbackBase = options.feedback ?? 0.94;
    this.delay = new DelayLine(this.sampleRate / 25);
    this.loopFilter = new OnePole();
    this.bellFilter = new Biquad();
    this.bellLowpass = new Biquad();
    this.muteLowpass = new Biquad();
    this.mutePeak = new Biquad();
    this.muteHighpass = new Biquad();
    this.dc = new DCBlocker();
    this.lip = new LipOscillator({ mass: this.lipMass });
    this.allpassState = { value: 0 };
    this.borePressure = 0;
  }
  reset() {
    this.delay.clear();
    this.loopFilter.reset();
    this.bellFilter.reset();
    this.bellLowpass.reset();
    this.muteLowpass.reset();
    this.mutePeak.reset();
    this.muteHighpass.reset();
    this.dc.reset();
    this.lip.reset();
    this.allpassState.value = 0;
    this.borePressure = 0;
  }
  configureMute(muteName, fundamentalFreq) {
    const profile = muteProfile(muteName);
    const sr = this.sampleRate;
    const baseCutoff = 900 + this.brightness * 5200 + fundamentalFreq * 2.2;
    this.muteLowpass.lowpass(baseCutoff * profile.lowpassMul, 0.8, sr);
    this.mutePeak.peaking(profile.resonanceHz, 1.4, profile.resonanceDb, sr);
    this.muteHighpass.highpass(profile.highpassHz, 0.7, sr);
    return profile;
  }
  renderNote(options = {}) {
    const sr = this.sampleRate;
    const midi = options.midi ?? 60;
    const duration = options.duration ?? 1;
    const velocity = clamp(options.velocity ?? 88, 1, 127);
    const articulation = options.articulation ?? "normal";
    const mute = options.mute ?? "none";
    const seed = options.seed ?? 1234;
    const rng = mulberry32(seed);
    const totalSamples = Math.max(1, Math.round(duration * sr));
    const out = new Float32Array(totalSamples);
    const startFreq = midiToFreq(options.fromMidi ?? midi);
    const endFreq = midiToFreq(options.toMidi ?? midi);
    const glissTime = options.glissandoSec ?? (options.fromMidi !== undefined ? Math.min(duration, 0.45) : 0);
    const detuneCents = options.detuneCents ?? 0;
    const growl = clamp(options.growl ?? 0, 0, 1);
    const flutter = clamp(options.flutter ?? 0, 0, 1);
    const breath = clamp(options.breath ?? 0.12, 0, 1);
    const wah = options.wah ?? null;
    const profile = this.configureMute(mute, endFreq);
    const art = articulationProfile(articulation);
    this.reset();
    this.configureMute(mute, endFreq);
    this.lip.tuneTo(endFreq);
    const dynamicBrightness = 0.35 + 0.85 * (velocity / 127);
    const loopCutoff = clamp(
      (700 + this.brightness * 4600) * dynamicBrightness + endFreq * 3,
      500,
      sr * 0.45,
    );
    this.loopFilter.setLowpass(loopCutoff, sr);
    this.bellFilter.highshelf(1800 + this.brightness * 1800, 0.7, 2.5 * this.brightness, sr);
    this.bellLowpass.lowpass(clamp(1100 + this.brightness * 6200 + endFreq * 4, 800, sr * 0.45), 0.72, sr);
    let phase = rng() * 0.1;
    let noiseState = 0;
    let growlPhase = rng() * Math.PI * 2;
    let flutterPhase = 0;
    const feedback = clamp(this.feedbackBase - (1 - velocity / 127) * 0.025, 0.82, 0.985);
    const gain = velocityToGain(velocity) * profile.gain;
    const tongueSamples = Math.round(sr * 0.018);
    for (let i = 0; i < totalSamples; i++) {
      const t = i / sr;
      let freq = endFreq;
      if (glissTime > 0 && t < glissTime) {
        const glideT = smoothstep(t / glissTime);
        freq = Math.exp(lerp(Math.log(startFreq), Math.log(endFreq), glideT));
      }
      const bendCents = pitchBendAt(t, duration, options) + detuneCents;
      freq *= Math.pow(2, bendCents / 1200);
      const env = envelopeAt(t, duration, articulation, velocity);
      const mouthPressure = env * (0.55 + 0.75 * (velocity / 127));
      phase += freq / sr;
      if (phase >= 1) phase -= Math.floor(phase);
      const lipWave = Math.pow(Math.max(0, Math.sin(2 * Math.PI * phase)), 1.35) - 0.32;
      const lipFlow = this.lip.step(mouthPressure, this.borePressure, 1 / sr);
      const delaySamples = clamp(sr / freq - 2.4, 3, sr / 25);
      const boreOut = this.delay.readAllpass(delaySamples, this.allpassState);
      const reflected = this.loopFilter.process(boreOut) * feedback;
      const tongue = i < tongueSamples ? (rng() * 2 - 1) * art.tongueNoise * (1 - i / tongueSamples) : 0;
      const white = rng() * 2 - 1;
      noiseState += 0.18 * (white - noiseState);
      const breathNoise = noiseState * breath * env * 0.16 * (0.35 + this.brightness);
      const excitation = (lipWave * 0.72 + lipFlow * 0.1) * mouthPressure + tongue * env;
      const intoBore = Math.tanh(excitation + reflected * 0.96);
      this.delay.write(intoBore);
      this.borePressure = boreOut * 0.6;
      let sample = boreOut * 0.78 + lipWave * mouthPressure * 0.3;
      sample = this.bellLowpass.process(this.bellFilter.process(sample));
      if (mute !== "none" || wah) {
        if (wah && i % 64 === 0) {
          const wahFreq = 650 + 1400 * (0.5 + 0.5 * Math.sin(2 * Math.PI * (wah.rateHz ?? 1.6) * t + (wah.phase ?? 0)));
          this.mutePeak.peaking(wahFreq, 2.2, 9, sr);
        }
        sample = this.muteLowpass.process(sample);
        sample = this.mutePeak.process(sample);
        sample = this.muteHighpass.process(sample);
      }
      if (growl > 0) {
        growlPhase += (2 * Math.PI * 31) / sr;
        const growlMod = 1 - growl * 0.55 * (0.5 + 0.5 * Math.sin(growlPhase));
        const growlNoise = (rng() * 2 - 1) * growl * 0.11 * env;
        sample = sample * growlMod + growlNoise;
      }
      if (flutter > 0) {
        flutterPhase += (2 * Math.PI * 23) / sr;
        const gate = Math.sin(flutterPhase) > -0.25 ? 1 : 0.22;
        sample *= lerp(1, gate, flutter);
      }
      sample += breathNoise;
      sample = this.dc.process(sample);
      out[i] = Math.tanh(sample * gain * 1.15) * 0.92;
    }
    return out;
  }
  renderLegatoPhrase(notes, options = {}) {
    const sr = this.sampleRate;
    const gapSec = options.gapSec ?? 0.01;
    const buffers = [];
    let total = 0;
    for (let idx = 0; idx < notes.length; idx++) {
      const note = notes[idx];
      const prev = notes[idx - 1];
      const buffer = this.renderNote({
        ...options,
        midi: note.midi,
        duration: note.duration,
        velocity: note.velocity ?? options.velocity ?? 88,
        articulation: idx === 0 ? note.articulation ?? "normal" : note.articulation ?? "legato",
        fromMidi: idx > 0 && note.legatoFromPrev !== false ? prev.midi : undefined,
        glissandoSec: idx > 0 ? Math.min(0.14, note.duration * 0.4) : 0,
        seed: (options.seed ?? 99) + idx * 7919,
        mute: note.mute ?? options.mute,
        growl: note.growl ?? options.growl,
        flutter: note.flutter ?? options.flutter,
        bend: note.bend ?? options.bend,
      });
      buffers.push(buffer);
      total += buffer.length + Math.round(gapSec * sr);
    }
    const out = new Float32Array(Math.max(0, total - Math.round(gapSec * sr)));
    let offset = 0;
    for (const buffer of buffers) {
      out.set(buffer, offset);
      offset += buffer.length + Math.round(gapSec * sr);
    }
    return out;
  }
}
export function renderBrassNote(options = {}) {
  const voice = new BrassVoice({
    sampleRate: options.sampleRate ?? 44100,
    brightness: options.brightness,
    boreLengthM: options.boreLengthM,
    bellDiameterM: options.bellDiameterM,
    lipMass: options.lipMass,
    feedback: options.feedback,
  });
  return voice.renderNote(options);
}
export function softClipBuffer(buffer, drive = 1) {
  const out = new Float32Array(buffer.length);
  for (let i = 0; i < buffer.length; i++) out[i] = Math.tanh(buffer[i] * drive);
  return out;
}
export function applyFade(buffer, sampleRate, fadeInSec, fadeOutSec) {
  const out = new Float32Array(buffer);
  const inSamples = Math.round(fadeInSec * sampleRate);
  const outSamples = Math.round(fadeOutSec * sampleRate);
  for (let i = 0; i < Math.min(inSamples, out.length); i++) out[i] *= smoothstep(i / Math.max(inSamples, 1));
  for (let i = 0; i < Math.min(outSamples, out.length); i++) {
    const index = out.length - 1 - i;
    out[index] *= smoothstep(i / Math.max(outSamples, 1));
  }
  return out;
}
export function crossfadeBuffers(a, b, crossfadeSamples) {
  const overlap = Math.min(crossfadeSamples, a.length, b.length);
  const out = new Float32Array(a.length + b.length - overlap);
  out.set(a.subarray(0, a.length - overlap), 0);
  for (let i = 0; i < overlap; i++) {
    const t = overlap <= 1 ? 1 : i / (overlap - 1);
    out[a.length - overlap + i] = a[a.length - overlap + i] * (1 - t) + b[i] * t;
  }
  out.set(b.subarray(overlap), a.length);
  return out;
}
