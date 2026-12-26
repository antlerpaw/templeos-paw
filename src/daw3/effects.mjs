import { Biquad, DelayLine, OnePole } from "./dsp.mjs";
import { clamp, clamp01, TAU } from "./util.mjs";
export class StereoDelay {
  constructor(sampleRate = 48000, opts = {}) {
    this.sampleRate = sampleRate;
    this.timeMsLeft = opts.timeMsLeft ?? 375;
    this.timeMsRight = opts.timeMsRight ?? 562;
    this.feedback = clamp01(opts.feedback ?? 0.35);
    this.mix = clamp01(opts.mix ?? 0.25);
    this.pingPong = opts.pingPong ?? false;
    this.lowpassHz = opts.lowpassHz ?? 6500;
    this.highpassHz = opts.highpassHz ?? 180;
    const maxSamples = sampleRate * 4;
    this.delayL = new DelayLine(maxSamples);
    this.delayR = new DelayLine(maxSamples);
    this.lpL = new OnePole(sampleRate, this.lowpassHz);
    this.lpR = new OnePole(sampleRate, this.lowpassHz);
    this.hpL = new OnePole(sampleRate, this.highpassHz, "highpass");
    this.hpR = new OnePole(sampleRate, this.highpassHz, "highpass");
  }
  setTempoSync(bpm, divisionLeft, divisionRight) {
    this.timeMsLeft = (divisionLeft * 60 / bpm) * 1000;
    this.timeMsRight = (divisionRight * 60 / bpm) * 1000;
    return this;
  }
  process(left, right) {
    const delaySamplesL = (this.timeMsLeft / 1000) * this.sampleRate;
    const delaySamplesR = (this.timeMsRight / 1000) * this.sampleRate;
    const wetL = this.delayL.read(delaySamplesL);
    const wetR = this.delayR.read(delaySamplesR);
    const filteredL = this.hpL.process(this.lpL.process(wetL));
    const filteredR = this.hpR.process(this.lpR.process(wetR));
    if (this.pingPong) {
      this.delayL.write(left + filteredR * this.feedback);
      this.delayR.write(right + filteredL * this.feedback);
    } else {
      this.delayL.write(left + filteredL * this.feedback);
      this.delayR.write(right + filteredR * this.feedback);
    }
    return {
      left: left * (1 - this.mix) + wetL * this.mix,
      right: right * (1 - this.mix) + wetR * this.mix,
      wetLeft: wetL,
      wetRight: wetR,
    };
  }
  processBlock(left, right) {
    const outL = new Float32Array(left.length);
    const outR = new Float32Array(right.length);
    for (let i = 0; i < left.length; i++) {
      const out = this.process(left[i], right[i]);
      outL[i] = out.left;
      outR[i] = out.right;
    }
    return { left: outL, right: outR };
  }
  clear() {
    this.delayL.clear();
    this.delayR.clear();
    this.lpL.reset();
    this.lpR.reset();
  }
}
class CombFilter {
  constructor(size, damping, feedback) {
    this.buffer = new Float32Array(size);
    this.index = 0;
    this.damping = damping;
    this.feedback = feedback;
    this.store = 0;
  }
  process(x) {
    const out = this.buffer[this.index];
    this.store = out * (1 - this.damping) + this.store * this.damping;
    this.buffer[this.index] = x + this.store * this.feedback;
    this.index = (this.index + 1) % this.buffer.length;
    return out;
  }
  clear() {
    this.buffer.fill(0);
    this.store = 0;
  }
}
class AllpassFilter {
  constructor(size, feedback) {
    this.buffer = new Float32Array(size);
    this.index = 0;
    this.feedback = feedback;
  }
  process(x) {
    const buffered = this.buffer[this.index];
    const out = -x + buffered;
    this.buffer[this.index] = x + buffered * this.feedback;
    this.index = (this.index + 1) % this.buffer.length;
    return out;
  }
  clear() {
    this.buffer.fill(0);
  }
}
export class ReverbLite {
  constructor(sampleRate = 48000, opts = {}) {
    this.sampleRate = sampleRate;
    this.roomSize = clamp01(opts.roomSize ?? 0.72);
    this.damping = clamp01(opts.damping ?? 0.45);
    this.mix = clamp01(opts.mix ?? 0.28);
    this.predelayMs = opts.predelayMs ?? 18;
    this.width = clamp01(opts.width ?? 0.85);
    this.buildNetwork();
    this.predelayL = new DelayLine(sampleRate);
    this.predelayR = new DelayLine(sampleRate);
    this.hpL = new OnePole(sampleRate, opts.highpassHz ?? 120, "highpass");
    this.hpR = new OnePole(sampleRate, opts.highpassHz ?? 120, "highpass");
  }
  buildNetwork() {
    const scale = this.sampleRate / 44100;
    const combTunings = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617];
    const allpassTunings = [556, 441, 341, 225];
    const feedback = 0.72 + this.roomSize * 0.24;
    const damping = this.damping * 0.55;
    const makeChannel = (stereoSpread) => ({
      combs: combTunings.map((t) => new CombFilter(Math.round((t + stereoSpread) * scale), damping, feedback)),
      allpasses: allpassTunings.map((t) => new AllpassFilter(Math.round((t + stereoSpread) * scale), 0.5)),
    });
    this.channelL = makeChannel(0);
    this.channelR = makeChannel(23);
  }
  setRoomSize(roomSize) {
    this.roomSize = clamp01(roomSize);
    this.buildNetwork();
  }
  processChannel(channel, input) {
    let sum = 0;
    for (const comb of channel.combs) sum += comb.process(input);
    sum /= channel.combs.length;
    let out = sum;
    for (const ap of channel.allpasses) out = ap.process(out);
    return out;
  }
  process(left, right) {
    const predelaySamples = (this.predelayMs / 1000) * this.sampleRate;
    const delayedL = this.predelayL.tapWriteRead(left, predelaySamples);
    const delayedR = this.predelayR.tapWriteRead(right, predelaySamples);
    const inputL = this.hpL.process(delayedL);
    const inputR = this.hpR.process(delayedR);
    const mono = (inputL + inputR) * 0.5;
    const wetLRaw = this.processChannel(this.channelL, mono + inputL * 0.25);
    const wetRRaw = this.processChannel(this.channelR, mono + inputR * 0.25);
    const wetL = wetLRaw * this.width + wetRRaw * (1 - this.width);
    const wetR = wetRRaw * this.width + wetLRaw * (1 - this.width);
    return {
      left: left * (1 - this.mix) + wetL * this.mix * 2.2,
      right: right * (1 - this.mix) + wetR * this.mix * 2.2,
      wetLeft: wetL * 2.2,
      wetRight: wetR * 2.2,
    };
  }
  processBlock(left, right) {
    const outL = new Float32Array(left.length);
    const outR = new Float32Array(right.length);
    for (let i = 0; i < left.length; i++) {
      const out = this.process(left[i], right[i]);
      outL[i] = out.left;
      outR[i] = out.right;
    }
    return { left: outL, right: outR };
  }
  clear() {
    for (const ch of [this.channelL, this.channelR]) {
      for (const c of ch.combs) c.clear();
      for (const a of ch.allpasses) a.clear();
    }
    this.predelayL.clear();
    this.predelayR.clear();
  }
  impulseResponse(seconds = 2) {
    const frames = Math.round(seconds * this.sampleRate);
    const left = new Float32Array(frames);
    const right = new Float32Array(frames);
    left[0] = 1;
    right[0] = 1;
    const savedMix = this.mix;
    this.mix = 1;
    const out = this.processBlock(left, right);
    this.mix = savedMix;
    this.clear();
    return out;
  }
}
export class Chorus {
  constructor(sampleRate = 48000, opts = {}) {
    this.sampleRate = sampleRate;
    this.rateHz = opts.rateHz ?? 0.65;
    this.depthMs = opts.depthMs ?? 4.5;
    this.baseDelayMs = opts.baseDelayMs ?? 14;
    this.mix = clamp01(opts.mix ?? 0.35);
    this.feedback = clamp(opts.feedback ?? 0.12, -0.9, 0.9);
    this.voices = opts.voices ?? 2;
    this.phase = 0;
    const maxSamples = Math.round(sampleRate * 0.08);
    this.delayL = new DelayLine(maxSamples);
    this.delayR = new DelayLine(maxSamples);
  }
  process(left, right) {
    this.phase += this.rateHz / this.sampleRate;
    let wetL = 0;
    let wetR = 0;
    for (let v = 0; v < this.voices; v++) {
      const phaseOffset = v / this.voices;
      const modL = Math.sin(TAU * (this.phase + phaseOffset));
      const modR = Math.sin(TAU * (this.phase + phaseOffset + 0.25));
      const delayL = ((this.baseDelayMs + modL * this.depthMs) / 1000) * this.sampleRate;
      const delayR = ((this.baseDelayMs + modR * this.depthMs) / 1000) * this.sampleRate;
      wetL += this.delayL.read(delayL) / this.voices;
      wetR += this.delayR.read(delayR) / this.voices;
    }
    this.delayL.write(left + wetL * this.feedback);
    this.delayR.write(right + wetR * this.feedback);
    return {
      left: left * (1 - this.mix) + wetL * this.mix,
      right: right * (1 - this.mix) + wetR * this.mix,
      wetLeft: wetL,
      wetRight: wetR,
    };
  }
  processBlock(left, right) {
    const outL = new Float32Array(left.length);
    const outR = new Float32Array(right.length);
    for (let i = 0; i < left.length; i++) {
      const out = this.process(left[i], right[i]);
      outL[i] = out.left;
      outR[i] = out.right;
    }
    return { left: outL, right: outR };
  }
  clear() {
    this.delayL.clear();
    this.delayR.clear();
    this.phase = 0;
  }
}
export class SendBus {
  constructor(name, effect, sampleRate = 48000) {
    this.name = name;
    this.effect = effect;
    this.sampleRate = sampleRate;
    this.returnGain = 1;
    this.muted = false;
    this.inputL = null;
    this.inputR = null;
  }
  beginBlock(frames) {
    this.inputL = new Float32Array(frames);
    this.inputR = new Float32Array(frames);
  }
  send(left, right, amount, offset = 0) {
    if (!this.inputL || amount === 0) return;
    for (let i = 0; i < left.length; i++) {
      this.inputL[offset + i] += left[i] * amount;
      this.inputR[offset + i] += right[i] * amount;
    }
  }
  renderReturn(outLeft, outRight, offset = 0) {
    if (this.muted || !this.inputL) return;
    const frames = this.inputL.length;
    for (let i = 0; i < frames; i++) {
      const wet = this.effect.process(this.inputL[i], this.inputR[i]);
      const wetL = wet.wetLeft ?? wet.left;
      const wetR = wet.wetRight ?? wet.right;
      outLeft[offset + i] += wetL * this.returnGain;
      outRight[offset + i] += wetR * this.returnGain;
    }
  }
}
export class EffectsChain {
  constructor(sampleRate = 48000, opts = {}) {
    this.sampleRate = sampleRate;
    this.delay = new StereoDelay(sampleRate, opts.delay);
    this.reverb = new ReverbLite(sampleRate, opts.reverb);
    this.chorus = new Chorus(sampleRate, opts.chorus);
    this.delaySend = new SendBus("delay", this.delay, sampleRate);
    this.reverbSend = new SendBus("reverb", this.reverb, sampleRate);
    this.chorusInsertMix = opts.chorus?.mix ?? 0;
    this.chorus.mix = this.chorusInsertMix;
    this.buses = [this.delaySend, this.reverbSend];
  }
  processBlock(dryLeft, dryRight, sends = {}) {
    const frames = dryLeft.length;
    const outL = Float32Array.from(dryLeft);
    const outR = Float32Array.from(dryRight);
    if (this.chorusInsertMix > 0) {
      const chorused = this.chorus.processBlock(dryLeft, dryRight);
      outL.set(chorused.left);
      outR.set(chorused.right);
    }
    this.delaySend.beginBlock(frames);
    this.reverbSend.beginBlock(frames);
    this.delaySend.send(dryLeft, dryRight, sends.delay ?? 0);
    this.reverbSend.send(dryLeft, dryRight, sends.reverb ?? 0);
    this.delaySend.renderReturn(outL, outR);
    this.reverbSend.renderReturn(outL, outR);
    return { left: outL, right: outR };
  }
  clear() {
    this.delay.clear();
    this.reverb.clear();
    this.chorus.clear();
  }
  applyPreset(name) {
    const presets = {
      dry: { delaySend: 0, reverbSend: 0, chorusMix: 0 },
      hall: { delaySend: 0.08, reverbSend: 0.5, chorusMix: 0.08, roomSize: 0.9, damping: 0.35 },
      room: { delaySend: 0.05, reverbSend: 0.28, chorusMix: 0, roomSize: 0.45, damping: 0.6 },
      dub: { delaySend: 0.55, reverbSend: 0.22, chorusMix: 0.12, feedback: 0.62 },
      dreamPop: { delaySend: 0.3, reverbSend: 0.55, chorusMix: 0.45, roomSize: 0.85 },
      slapback: { delaySend: 0.35, reverbSend: 0.1, chorusMix: 0, delayMs: 110, feedback: 0.08 },
    };
    if (!presets[name]) throw new Error(`unknown effects preset: ${name}`);
    const p = presets[name];
    if (p.roomSize !== undefined) this.reverb.setRoomSize(p.roomSize);
    if (p.damping !== undefined) {
      this.reverb.damping = p.damping;
      this.reverb.buildNetwork();
    }
    if (p.feedback !== undefined) this.delay.feedback = p.feedback;
    if (p.delayMs !== undefined) {
      this.delay.timeMsLeft = p.delayMs;
      this.delay.timeMsRight = p.delayMs * 1.02;
    }
    this.chorusInsertMix = p.chorusMix;
    this.chorus.mix = p.chorusMix;
    return { delay: p.delaySend, reverb: p.reverbSend };
  }
}
