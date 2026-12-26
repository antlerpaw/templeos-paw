import { SeededRandom, clamp, dbToGain, midiToFreq } from "./util.mjs";
import { envelopeValueAt } from "./automation.mjs";
export const WAVEFORMS = ["sine", "triangle", "sawtooth", "square", "pulse", "noise"];
export function oscillatorSample(waveform, phase, { pulseWidth = 0.5, random = null } = {}) {
  const p = ((phase % 1) + 1) % 1;
  switch (waveform) {
    case "triangle": return p < 0.5 ? p * 4 - 1 : 3 - p * 4;
    case "sawtooth": return p * 2 - 1;
    case "square": return p < 0.5 ? 1 : -1;
    case "pulse": return p < pulseWidth ? 1 : -1;
    case "noise": return random ? random.range(-1, 1) : Math.random() * 2 - 1;
    case "sine":
    default: return Math.sin(2 * Math.PI * p);
  }
}
export function polyBlep(phase, phaseIncrement) {
  const p = ((phase % 1) + 1) % 1;
  if (p < phaseIncrement) {
    const t = p / phaseIncrement;
    return t + t - t * t - 1;
  }
  if (p > 1 - phaseIncrement) {
    const t = (p - 1) / phaseIncrement;
    return t * t + t + t + 1;
  }
  return 0;
}
export function bandLimitedSaw(phase, phaseIncrement) {
  const p = ((phase % 1) + 1) % 1;
  return p * 2 - 1 - polyBlep(p, phaseIncrement);
}
export function bandLimitedSquare(phase, phaseIncrement, pulseWidth = 0.5) {
  const p = ((phase % 1) + 1) % 1;
  let value = p < pulseWidth ? 1 : -1;
  value += polyBlep(p, phaseIncrement);
  value -= polyBlep(p - pulseWidth, phaseIncrement);
  return value;
}
export class BiquadFilter {
  constructor({ type = "lowpass", frequency = 1000, q = 0.7071, gainDb = 0, sampleRate = 44100 } = {}) {
    this.type = type;
    this.sampleRate = sampleRate;
    this.x1 = 0;
    this.x2 = 0;
    this.y1 = 0;
    this.y2 = 0;
    this.setParams(frequency, q, gainDb);
  }
  setParams(frequency, q = 0.7071, gainDb = 0) {
    const freq = clamp(frequency, 10, this.sampleRate / 2 - 10);
    const omega = (2 * Math.PI * freq) / this.sampleRate;
    const sin = Math.sin(omega);
    const cos = Math.cos(omega);
    const alpha = sin / (2 * Math.max(0.0001, q));
    const amp = dbToGain(gainDb);
    let b0 = 1;
    let b1 = 0;
    let b2 = 0;
    let a0 = 1;
    let a1 = 0;
    let a2 = 0;
    switch (this.type) {
      case "highpass":
        b0 = (1 + cos) / 2; b1 = -(1 + cos); b2 = (1 + cos) / 2;
        a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
        break;
      case "bandpass":
        b0 = alpha; b1 = 0; b2 = -alpha;
        a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
        break;
      case "notch":
        b0 = 1; b1 = -2 * cos; b2 = 1;
        a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
        break;
      case "peaking":
        b0 = 1 + alpha * amp; b1 = -2 * cos; b2 = 1 - alpha * amp;
        a0 = 1 + alpha / amp; a1 = -2 * cos; a2 = 1 - alpha / amp;
        break;
      case "lowshelf": {
        const beta = 2 * Math.sqrt(amp) * alpha;
        b0 = amp * ((amp + 1) - (amp - 1) * cos + beta);
        b1 = 2 * amp * ((amp - 1) - (amp + 1) * cos);
        b2 = amp * ((amp + 1) - (amp - 1) * cos - beta);
        a0 = (amp + 1) + (amp - 1) * cos + beta;
        a1 = -2 * ((amp - 1) + (amp + 1) * cos);
        a2 = (amp + 1) + (amp - 1) * cos - beta;
        break;
      }
      case "highshelf": {
        const beta = 2 * Math.sqrt(amp) * alpha;
        b0 = amp * ((amp + 1) + (amp - 1) * cos + beta);
        b1 = -2 * amp * ((amp - 1) + (amp + 1) * cos);
        b2 = amp * ((amp + 1) + (amp - 1) * cos - beta);
        a0 = (amp + 1) - (amp - 1) * cos + beta;
        a1 = 2 * ((amp - 1) - (amp + 1) * cos);
        a2 = (amp + 1) - (amp - 1) * cos - beta;
        break;
      }
      case "lowpass":
      default:
        b0 = (1 - cos) / 2; b1 = 1 - cos; b2 = (1 - cos) / 2;
        a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
        break;
    }
    this.b0 = b0 / a0;
    this.b1 = b1 / a0;
    this.b2 = b2 / a0;
    this.a1 = a1 / a0;
    this.a2 = a2 / a0;
    this.frequency = freq;
    this.q = q;
    this.gainDb = gainDb;
    return this;
  }
  processSample(input) {
    const output = this.b0 * input + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1;
    this.x1 = input;
    this.y2 = this.y1;
    this.y1 = output;
    return output;
  }
  processBuffer(buffer) {
    const out = new Float32Array(buffer.length);
    for (let i = 0; i < buffer.length; i++) out[i] = this.processSample(buffer[i]);
    return out;
  }
  reset() {
    this.x1 = 0;
    this.x2 = 0;
    this.y1 = 0;
    this.y2 = 0;
  }
  magnitudeAt(frequency) {
    const omega = (2 * Math.PI * frequency) / this.sampleRate;
    const cos1 = Math.cos(omega);
    const cos2 = Math.cos(2 * omega);
    const sin1 = Math.sin(omega);
    const sin2 = Math.sin(2 * omega);
    const numRe = this.b0 + this.b1 * cos1 + this.b2 * cos2;
    const numIm = -(this.b1 * sin1 + this.b2 * sin2);
    const denRe = 1 + this.a1 * cos1 + this.a2 * cos2;
    const denIm = -(this.a1 * sin1 + this.a2 * sin2);
    return Math.sqrt((numRe ** 2 + numIm ** 2) / (denRe ** 2 + denIm ** 2));
  }
}
export function applyFilter(buffer, params) {
  return new BiquadFilter(params).processBuffer(buffer);
}
export class DelayEffect {
  constructor({ sampleRate = 44100, delaySeconds = 0.375, feedback = 0.35, mix = 0.3, damping = 0.3, pingPong = false } = {}) {
    this.sampleRate = sampleRate;
    this.delaySeconds = delaySeconds;
    this.feedback = clamp(feedback, 0, 0.95);
    this.mix = clamp(mix, 0, 1);
    this.damping = clamp(damping, 0, 1);
    this.pingPong = pingPong;
  }
  static syncedToBpm(bpm, divisionBeats = 0.75, options = {}) {
    return new DelayEffect({ ...options, delaySeconds: (60 / bpm) * divisionBeats });
  }
  processMono(input) {
    const delaySamples = Math.max(1, Math.round(this.delaySeconds * this.sampleRate));
    const tailSamples = Math.round(delaySamples * 8);
    const out = new Float32Array(input.length + tailSamples);
    const line = new Float32Array(delaySamples);
    let writeIndex = 0;
    let damped = 0;
    for (let i = 0; i < out.length; i++) {
      const dry = i < input.length ? input[i] : 0;
      const delayed = line[writeIndex];
      damped = damped + (1 - this.damping) * (delayed - damped);
      line[writeIndex] = dry + damped * this.feedback;
      out[i] = dry * (1 - this.mix) + delayed * this.mix;
      writeIndex = (writeIndex + 1) % delaySamples;
    }
    return out;
  }
  processStereo(leftIn, rightIn) {
    if (!this.pingPong) {
      return { left: this.processMono(leftIn), right: this.processMono(rightIn) };
    }
    const delaySamples = Math.max(1, Math.round(this.delaySeconds * this.sampleRate));
    const tailSamples = Math.round(delaySamples * 8);
    const length = Math.max(leftIn.length, rightIn.length) + tailSamples;
    const left = new Float32Array(length);
    const right = new Float32Array(length);
    const lineLeft = new Float32Array(delaySamples);
    const lineRight = new Float32Array(delaySamples);
    let writeIndex = 0;
    for (let i = 0; i < length; i++) {
      const dryLeft = i < leftIn.length ? leftIn[i] : 0;
      const dryRight = i < rightIn.length ? rightIn[i] : 0;
      const delayedLeft = lineLeft[writeIndex];
      const delayedRight = lineRight[writeIndex];
      lineLeft[writeIndex] = dryLeft + delayedRight * this.feedback;
      lineRight[writeIndex] = dryRight + delayedLeft * this.feedback;
      left[i] = dryLeft * (1 - this.mix) + delayedLeft * this.mix;
      right[i] = dryRight * (1 - this.mix) + delayedRight * this.mix;
      writeIndex = (writeIndex + 1) % delaySamples;
    }
    return { left, right };
  }
  tailSeconds() {
    if (this.feedback <= 0) return this.delaySeconds;
    const repeats = Math.log(0.001) / Math.log(this.feedback);
    return this.delaySeconds * Math.min(32, repeats);
  }
}
class CombFilter {
  constructor(delaySamples, feedback, damping) {
    this.buffer = new Float32Array(delaySamples);
    this.index = 0;
    this.feedback = feedback;
    this.damping = damping;
    this.store = 0;
  }
  process(input) {
    const output = this.buffer[this.index];
    this.store = output * (1 - this.damping) + this.store * this.damping;
    this.buffer[this.index] = input + this.store * this.feedback;
    this.index = (this.index + 1) % this.buffer.length;
    return output;
  }
}
class AllpassFilter {
  constructor(delaySamples, feedback = 0.5) {
    this.buffer = new Float32Array(delaySamples);
    this.index = 0;
    this.feedback = feedback;
  }
  process(input) {
    const buffered = this.buffer[this.index];
    const output = buffered - input;
    this.buffer[this.index] = input + buffered * this.feedback;
    this.index = (this.index + 1) % this.buffer.length;
    return output;
  }
}
export class ReverbEffect {
  constructor({ sampleRate = 44100, roomSize = 0.7, damping = 0.5, mix = 0.33, width = 0.8, freeze = false } = {}) {
    this.sampleRate = sampleRate;
    this.roomSize = clamp(roomSize, 0, 1);
    this.damping = clamp(damping, 0, 1);
    this.mix = clamp(mix, 0, 1);
    this.width = clamp(width, 0, 1);
    this.freeze = freeze;
  }
  #makeNetwork(spreadSamples) {
    const scale = this.sampleRate / 44100;
    const combTunings = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617];
    const allpassTunings = [556, 441, 341, 225];
    const feedback = this.freeze ? 1 : 0.7 + this.roomSize * 0.28;
    const damping = this.freeze ? 0 : this.damping * 0.4;
    return {
      combs: combTunings.map((tuning) => new CombFilter(Math.max(1, Math.round(tuning * scale) + spreadSamples), feedback, damping)),
      allpasses: allpassTunings.map((tuning) => new AllpassFilter(Math.max(1, Math.round(tuning * scale) + spreadSamples), 0.5)),
    };
  }
  #processNetwork(network, input) {
    let sum = 0;
    for (const comb of network.combs) sum += comb.process(input);
    let output = sum / network.combs.length;
    for (const allpass of network.allpasses) output = allpass.process(output);
    return output;
  }
  processStereo(leftIn, rightIn) {
    const tailSamples = Math.round(this.sampleRate * (0.5 + this.roomSize * 2.5));
    const length = Math.max(leftIn.length, rightIn.length) + tailSamples;
    const left = new Float32Array(length);
    const right = new Float32Array(length);
    const networkLeft = this.#makeNetwork(0);
    const networkRight = this.#makeNetwork(23);
    const wet1 = this.mix * (this.width / 2 + 0.5);
    const wet2 = this.mix * ((1 - this.width) / 2);
    const dry = 1 - this.mix;
    for (let i = 0; i < length; i++) {
      const dryLeft = i < leftIn.length ? leftIn[i] : 0;
      const dryRight = i < rightIn.length ? rightIn[i] : 0;
      const input = (dryLeft + dryRight) * 0.5 * 0.6;
      const wetLeft = this.#processNetwork(networkLeft, input);
      const wetRight = this.#processNetwork(networkRight, input);
      left[i] = dryLeft * dry + wetLeft * wet1 + wetRight * wet2;
      right[i] = dryRight * dry + wetRight * wet1 + wetLeft * wet2;
    }
    return { left, right };
  }
  processMono(input) {
    const { left } = this.processStereo(input, input);
    return left;
  }
  impulseResponse(durationSeconds = 2) {
    const impulse = new Float32Array(1);
    impulse[0] = 1;
    const { left, right } = this.processStereo(impulse, impulse);
    const count = Math.min(left.length, Math.round(durationSeconds * this.sampleRate));
    return { left: left.slice(0, count), right: right.slice(0, count) };
  }
}
export class ChorusEffect {
  constructor({ sampleRate = 44100, rateHz = 0.8, depthMs = 4, baseDelayMs = 18, mix = 0.5, feedback = 0.1 } = {}) {
    this.sampleRate = sampleRate;
    this.rateHz = rateHz;
    this.depthMs = depthMs;
    this.baseDelayMs = baseDelayMs;
    this.mix = clamp(mix, 0, 1);
    this.feedback = clamp(feedback, 0, 0.9);
  }
  processMono(input, phaseOffset = 0) {
    const maxDelay = Math.ceil(((this.baseDelayMs + this.depthMs + 2) / 1000) * this.sampleRate);
    const line = new Float32Array(maxDelay);
    const out = new Float32Array(input.length);
    let writeIndex = 0;
    for (let i = 0; i < input.length; i++) {
      const lfo = Math.sin(2 * Math.PI * (this.rateHz * (i / this.sampleRate) + phaseOffset));
      const delaySamples = ((this.baseDelayMs + this.depthMs * lfo) / 1000) * this.sampleRate;
      const readPosition = writeIndex - delaySamples;
      const index0 = ((Math.floor(readPosition) % maxDelay) + maxDelay) % maxDelay;
      const index1 = (index0 + 1) % maxDelay;
      const frac = readPosition - Math.floor(readPosition);
      const delayed = line[index0] * (1 - frac) + line[index1] * frac;
      line[writeIndex] = input[i] + delayed * this.feedback;
      out[i] = input[i] * (1 - this.mix) + delayed * this.mix;
      writeIndex = (writeIndex + 1) % maxDelay;
    }
    return out;
  }
  processStereo(leftIn, rightIn) {
    return { left: this.processMono(leftIn, 0), right: this.processMono(rightIn, 0.25) };
  }
}
export function waveshape(buffer, { drive = 2, type = "tanh", mix = 1 } = {}) {
  const out = new Float32Array(buffer.length);
  for (let i = 0; i < buffer.length; i++) {
    const x = buffer[i] * drive;
    let shaped;
    if (type === "hardClip") shaped = clamp(x, -1, 1);
    else if (type === "softClip") shaped = x / (1 + Math.abs(x));
    else if (type === "foldback") {
      shaped = x;
      while (shaped > 1 || shaped < -1) {
        if (shaped > 1) shaped = 2 - shaped;
        if (shaped < -1) shaped = -2 - shaped;
      }
    } else if (type === "bitcrush") {
      const levels = 16;
      shaped = Math.round(clamp(x, -1, 1) * levels) / levels;
    } else shaped = Math.tanh(x);
    out[i] = buffer[i] * (1 - mix) + shaped * mix;
  }
  return out;
}
export function bitcrush(buffer, { bits = 8, downsample = 1 } = {}) {
  const levels = 2 ** clamp(bits, 1, 16);
  const out = new Float32Array(buffer.length);
  let held = 0;
  for (let i = 0; i < buffer.length; i++) {
    if (i % Math.max(1, Math.round(downsample)) === 0) {
      held = Math.round(clamp(buffer[i], -1, 1) * levels) / levels;
    }
    out[i] = held;
  }
  return out;
}
export function tremolo(buffer, { sampleRate = 44100, rateHz = 5, depth = 0.5, shape = "sine" } = {}) {
  const out = new Float32Array(buffer.length);
  for (let i = 0; i < buffer.length; i++) {
    const phase = (i / sampleRate) * rateHz;
    const lfo = shape === "square" ? (phase % 1 < 0.5 ? 1 : -1) : Math.sin(2 * Math.PI * phase);
    out[i] = buffer[i] * (1 - depth / 2 + (depth / 2) * lfo);
  }
  return out;
}
export function renderNote(note, {
  sampleRate = 44100, waveform = "sawtooth", attack = 0.005, decay = 0.12,
  sustain = 0.7, release = 0.18, cutoff = 3800, resonance = 0.9,
  velocityToCutoff = true, seed = 1,
} = {}) {
  const noteSeconds = note.durationSeconds ?? 0.5;
  const totalSeconds = noteSeconds + release + 0.05;
  const count = Math.max(1, Math.round(totalSeconds * sampleRate));
  const out = new Float32Array(count);
  const freq = midiToFreq(note.pitch);
  const velocityGain = clamp((note.velocity ?? 100) / 127, 0, 1);
  const random = new SeededRandom(seed + note.pitch * 17);
  const filter = new BiquadFilter({
    type: "lowpass",
    frequency: velocityToCutoff ? cutoff * (0.35 + velocityGain) : cutoff,
    q: resonance,
    sampleRate,
  });
  let phase = 0;
  const phaseIncrement = freq / sampleRate;
  for (let i = 0; i < count; i++) {
    const time = i / sampleRate;
    const envelope = envelopeValueAt(attack, decay, sustain, release, 0, noteSeconds, time);
    let sample;
    if (waveform === "sawtooth") sample = bandLimitedSaw(phase, phaseIncrement);
    else if (waveform === "square") sample = bandLimitedSquare(phase, phaseIncrement);
    else sample = oscillatorSample(waveform, phase, { random });
    phase += phaseIncrement;
    out[i] = filter.processSample(sample) * envelope * velocityGain;
  }
  return out;
}
export function renderNotes(notes, tempoMap, options = {}) {
  const sampleRate = options.sampleRate ?? 44100;
  const tailSeconds = options.tailSeconds ?? 0.6;
  let endSeconds = 0;
  const prepared = notes.filter((note) => !note.muted).map((note) => {
    const startSeconds = tempoMap.ticksToSeconds(note.start);
    const endTickSeconds = tempoMap.ticksToSeconds(note.start + note.duration);
    endSeconds = Math.max(endSeconds, endTickSeconds);
    return { ...note, startSeconds, durationSeconds: Math.max(0.01, endTickSeconds - startSeconds) };
  });
  const totalSamples = Math.max(1, Math.ceil((endSeconds + tailSeconds) * sampleRate));
  const left = new Float32Array(totalSamples);
  const right = new Float32Array(totalSamples);
  for (const note of prepared) {
    const rendered = renderNote(note, { ...options, sampleRate });
    const offset = Math.round(note.startSeconds * sampleRate);
    const pan = clamp(note.pan ?? 0, -1, 1);
    const angle = ((pan + 1) * Math.PI) / 4;
    const gainLeft = Math.cos(angle);
    const gainRight = Math.sin(angle);
    for (let i = 0; i < rendered.length && offset + i < totalSamples; i++) {
      left[offset + i] += rendered[i] * gainLeft;
      right[offset + i] += rendered[i] * gainRight;
    }
  }
  return { left, right, sampleRate, durationSeconds: totalSamples / sampleRate };
}
export function applyEffectChain(leftIn, rightIn, chain, { sampleRate = 44100 } = {}) {
  let left = leftIn;
  let right = rightIn;
  for (const step of chain) {
    if (step.bypassed) continue;
    const params = { sampleRate, ...(step.params ?? {}) };
    if (step.effect === "delay") {
      const result = new DelayEffect(params).processStereo(left, right);
      left = result.left;
      right = result.right;
    } else if (step.effect === "reverb") {
      const result = new ReverbEffect(params).processStereo(left, right);
      left = result.left;
      right = result.right;
    } else if (step.effect === "chorus") {
      const result = new ChorusEffect(params).processStereo(left, right);
      left = result.left;
      right = result.right;
    } else if (step.effect === "filter" || step.effect === "lowpass" || step.effect === "highpass") {
      const type = step.effect === "filter" ? (params.type ?? "lowpass") : step.effect;
      left = applyFilter(left, { ...params, type });
      right = applyFilter(right, { ...params, type });
    } else if (step.effect === "distortion") {
      left = waveshape(left, params);
      right = waveshape(right, params);
    } else if (step.effect === "tremolo") {
      left = tremolo(left, params);
      right = tremolo(right, params);
    } else {
      throw new RangeError(`applyEffectChain: unknown effect "${step.effect}"`);
    }
    const length = Math.max(left.length, right.length);
    if (left.length < length) {
      const padded = new Float32Array(length);
      padded.set(left);
      left = padded;
    }
    if (right.length < length) {
      const padded = new Float32Array(length);
      padded.set(right);
      right = padded;
    }
  }
  return { left, right };
}
export const EFFECT_PRESETS = {
  dottedEighthDelay: { effect: "delay", params: { delaySeconds: 0.375, feedback: 0.38, mix: 0.32, damping: 0.35 } },
  slapback: { effect: "delay", params: { delaySeconds: 0.11, feedback: 0.12, mix: 0.28, damping: 0.2 } },
  hallReverb: { effect: "reverb", params: { roomSize: 0.85, damping: 0.45, mix: 0.36, width: 0.9 } },
  roomReverb: { effect: "reverb", params: { roomSize: 0.4, damping: 0.6, mix: 0.22, width: 0.6 } },
  plateReverb: { effect: "reverb", params: { roomSize: 0.65, damping: 0.25, mix: 0.3, width: 1 } },
  warmChorus: { effect: "chorus", params: { rateHz: 0.7, depthMs: 5, mix: 0.45 } },
  lofiCrush: { effect: "distortion", params: { drive: 1.4, type: "bitcrush", mix: 0.8 } },
};
