// SPU: 24 ADPCM voices, ADSR envelopes, noise, pitch modulation,
// simple feedback reverb, CD audio mixing, 512KB sound RAM.
const ADPCM_FILTERS = [
  [0, 0],
  [60, 0],
  [115, -52],
  [98, -55],
  [122, -60],
];
function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}
function s16(v) {
  v &= 0xffff;
  return v >= 0x8000 ? v - 0x10000 : v;
}
export function decodeAdpcmBlock(block, prev1 = 0, prev2 = 0) {
  const shift = block[0] & 15;
  const filter = (block[0] >> 4) & 7;
  const flags = block[1];
  const [f0, f1] = ADPCM_FILTERS[Math.min(filter, 4)];
  const samples = new Int16Array(28);
  let p1 = prev1;
  let p2 = prev2;
  for (let i = 0; i < 28; i++) {
    const byte = block[2 + (i >> 1)];
    let nibble = i & 1 ? byte >> 4 : byte & 15;
    if (nibble >= 8) nibble -= 16;
    let sample = (nibble << 12) >> shift;
    sample += Math.floor((p1 * f0 + p2 * f1) / 64);
    sample = clamp(sample, -32768, 32767);
    samples[i] = sample;
    p2 = p1;
    p1 = sample;
  }
  return { samples, flags, prev1: p1, prev2: p2, shift, filter };
}
export function encodeAdpcmBlock(samples, prev1 = 0, prev2 = 0, flags = 0) {
  let best = null;
  for (let filter = 0; filter < 5; filter++) {
    for (let shift = 0; shift < 13; shift++) {
      const [f0, f1] = ADPCM_FILTERS[filter];
      let p1 = prev1;
      let p2 = prev2;
      let error = 0;
      const nibbles = [];
      for (let i = 0; i < 28; i++) {
        const target = samples[i] || 0;
        const predicted = Math.floor((p1 * f0 + p2 * f1) / 64);
        let nibble = Math.round(((target - predicted) << shift) / 4096);
        nibble = clamp(nibble, -8, 7);
        const decoded = clamp(((nibble << 12) >> shift) + predicted, -32768, 32767);
        error += (decoded - target) * (decoded - target);
        nibbles.push(nibble & 15);
        p2 = p1;
        p1 = decoded;
      }
      if (!best || error < best.error) {
        best = { filter, shift, nibbles, error, prev1: p1, prev2: p2 };
      }
    }
  }
  const block = new Uint8Array(16);
  block[0] = (best.filter << 4) | best.shift;
  block[1] = flags & 7;
  for (let i = 0; i < 14; i++) {
    block[2 + i] = best.nibbles[i * 2] | (best.nibbles[i * 2 + 1] << 4);
  }
  return { block, prev1: best.prev1, prev2: best.prev2, error: best.error };
}
class Voice {
  constructor(index) {
    this.index = index;
    this.reset();
  }
  reset() {
    this.volL = 0;
    this.volR = 0;
    this.pitch = 0x1000;
    this.startAddr = 0;
    this.adsrLo = 0;
    this.adsrHi = 0;
    this.adsrVol = 0;
    this.repeatAddr = 0;
    this.currentAddr = 0;
    this.active = false;
    this.phase = 0;
    this.blockSamples = new Int16Array(28);
    this.sampleIndex = 28;
    this.prev1 = 0;
    this.prev2 = 0;
    this.envelope = 0;
    this.envState = 'off';
    this.envCounter = 0;
    this.loopStart = 0;
    this.endFlag = false;
    this.lastSample = 0;
  }
  keyOn() {
    this.active = true;
    this.currentAddr = this.startAddr;
    this.loopStart = this.startAddr;
    this.phase = 0;
    this.sampleIndex = 28;
    this.prev1 = 0;
    this.prev2 = 0;
    this.envelope = 0;
    this.envState = 'attack';
    this.envCounter = 0;
    this.endFlag = false;
  }
  keyOff() {
    if (this.active) this.envState = 'release';
  }
  attackRate() {
    return (this.adsrLo >> 8) & 0x7f;
  }
  decayRate() {
    return (this.adsrLo >> 4) & 15;
  }
  sustainLevel() {
    return ((this.adsrLo & 15) + 1) / 16;
  }
  sustainRate() {
    return (this.adsrHi >> 6) & 0x7f;
  }
  sustainDirection() {
    return (this.adsrHi >> 14) & 1;
  }
  releaseRate() {
    return this.adsrHi & 31;
  }
  attackExponential() {
    return (this.adsrLo >> 15) & 1;
  }
  stepEnvelope() {
    const rateStep = (rate) => Math.max(1, Math.floor(32768 / Math.pow(2, Math.max(0, 31 - rate) / 4)));
    switch (this.envState) {
      case 'attack': {
        let inc = rateStep(this.attackRate());
        if (this.attackExponential() && this.envelope > 0x6000) inc = Math.max(1, inc >> 2);
        this.envelope += inc;
        if (this.envelope >= 0x7fff) {
          this.envelope = 0x7fff;
          this.envState = 'decay';
        }
        break;
      }
      case 'decay': {
        const target = Math.floor(this.sustainLevel() * 0x7fff);
        const dec = Math.max(1, Math.floor(this.envelope / Math.pow(2, 15 - this.decayRate())));
        this.envelope -= dec;
        if (this.envelope <= target) {
          this.envelope = target;
          this.envState = 'sustain';
        }
        break;
      }
      case 'sustain': {
        const step = rateStep(this.sustainRate()) >> 2;
        if (this.sustainDirection()) {
          this.envelope = Math.max(0, this.envelope - Math.max(1, step));
        } else {
          this.envelope = Math.min(0x7fff, this.envelope + Math.max(1, step));
        }
        break;
      }
      case 'release': {
        const dec = Math.max(1, Math.floor(this.envelope / Math.pow(2, 10 - Math.min(10, this.releaseRate() >> 1))) + (this.releaseRate() ? 1 : 32));
        this.envelope -= dec;
        if (this.envelope <= 0) {
          this.envelope = 0;
          this.envState = 'off';
          this.active = false;
        }
        break;
      }
      default:
        this.envelope = 0;
    }
    this.adsrVol = this.envelope;
  }
}
export class Spu {
  constructor() {
    this.ram = new Uint8Array(512 * 1024);
    this.voices = [];
    for (let i = 0; i < 24; i++) this.voices.push(new Voice(i));
    this.reset();
  }
  reset() {
    this.ram.fill(0);
    for (const v of this.voices) v.reset();
    this.mainVolL = 0x3fff;
    this.mainVolR = 0x3fff;
    this.reverbVolL = 0;
    this.reverbVolR = 0;
    this.keyOnReg = 0;
    this.keyOffReg = 0;
    this.pitchMod = 0;
    this.noiseMode = 0;
    this.reverbMode = 0;
    this.endFlags = 0;
    this.control = 0;
    this.status = 0;
    this.transferAddr = 0;
    this.currentAddr = 0;
    this.cdVolL = 0x3fff;
    this.cdVolR = 0x3fff;
    this.extVolL = 0;
    this.extVolR = 0;
    this.reverbBase = 0;
    this.irqAddr = 0;
    this.noiseState = 0x8000;
    this.noiseCounter = 0;
    this.cdQueue = [];
    this.reverbBufferL = new Float32Array(44100);
    this.reverbBufferR = new Float32Array(44100);
    this.reverbPos = 0;
    this.onIrq = null;
    this.sampleRate = 44100;
  }
  get enabled() {
    return (this.control & 0x8000) !== 0;
  }
  get muted() {
    return (this.control & 0x4000) === 0;
  }
  writeRam(addr, bytes) {
    for (let i = 0; i < bytes.length; i++) {
      this.ram[(addr + i) & 0x7ffff] = bytes[i];
    }
  }
  readRam(addr, length) {
    const out = new Uint8Array(length);
    for (let i = 0; i < length; i++) out[i] = this.ram[(addr + i) & 0x7ffff];
    return out;
  }
  pushCdAudio(samples) {
    for (const s of samples) this.cdQueue.push(s);
    if (this.cdQueue.length > 44100 * 4) {
      this.cdQueue.splice(0, this.cdQueue.length - 44100 * 4);
    }
  }
  keyOn(mask) {
    this.keyOnReg = mask & 0xffffff;
    for (let i = 0; i < 24; i++) {
      if (mask & (1 << i)) {
        this.voices[i].keyOn();
        this.endFlags &= ~(1 << i);
      }
    }
  }
  keyOff(mask) {
    this.keyOffReg = mask & 0xffffff;
    for (let i = 0; i < 24; i++) {
      if (mask & (1 << i)) this.voices[i].keyOff();
    }
  }
  nextNoise() {
    const shift = (this.control >> 8) & 15;
    const step = (this.control >> 10) & 3;
    this.noiseCounter++;
    const interval = Math.max(1, (16 - shift) * (step + 1));
    if (this.noiseCounter >= interval) {
      this.noiseCounter = 0;
      const feedback = ((this.noiseState >> 15) ^ (this.noiseState >> 12) ^
        (this.noiseState >> 11) ^ (this.noiseState >> 10)) & 1;
      this.noiseState = ((this.noiseState << 1) | feedback) & 0xffff;
    }
    return s16(this.noiseState);
  }
  fetchBlock(voice) {
    const addr = voice.currentAddr & 0x7ffff;
    const block = this.ram.subarray(addr, addr + 16);
    const decoded = decodeAdpcmBlock(block, voice.prev1, voice.prev2);
    voice.blockSamples = decoded.samples;
    voice.prev1 = decoded.prev1;
    voice.prev2 = decoded.prev2;
    voice.sampleIndex = 0;
    if (decoded.flags & 4) voice.loopStart = addr;
    const next = (addr + 16) & 0x7ffff;
    if (decoded.flags & 1) {
      this.endFlags |= 1 << voice.index;
      voice.endFlag = true;
      if (decoded.flags & 2) {
        voice.currentAddr = voice.repeatAddr ? voice.repeatAddr : voice.loopStart;
      } else {
        voice.envState = 'release';
        voice.currentAddr = next;
        voice.active = false;
      }
    } else {
      voice.currentAddr = next;
    }
    if (this.control & 0x40) {
      if (addr <= this.irqAddr && this.irqAddr < addr + 16 && this.onIrq) this.onIrq();
    }
  }
  voiceSample(voice, prevVoiceSample) {
    if (!voice.active && voice.envState === 'off') return 0;
    voice.stepEnvelope();
    let pitch = voice.pitch;
    if (this.pitchMod & (1 << voice.index)) {
      pitch = Math.floor(pitch * (1 + prevVoiceSample / 32768));
      pitch = clamp(pitch, 0, 0x3fff);
    }
    let raw;
    if (this.noiseMode & (1 << voice.index)) {
      raw = this.nextNoise();
      voice.phase += pitch / 4096;
    } else {
      if (voice.sampleIndex >= 28) this.fetchBlock(voice);
      const idx = Math.min(27, Math.floor(voice.phase));
      const frac = voice.phase - Math.floor(voice.phase);
      const cur = voice.blockSamples[idx];
      const nxt = idx < 27 ? voice.blockSamples[idx + 1] : cur;
      raw = cur + (nxt - cur) * frac;
      voice.phase += pitch / 4096;
      while (voice.phase >= 28) {
        voice.phase -= 28;
        voice.sampleIndex = 28;
        if (voice.active || voice.envState !== 'off') this.fetchBlock(voice);
      }
      voice.sampleIndex = Math.floor(voice.phase);
    }
    const out = (raw * voice.envelope) / 32768;
    voice.lastSample = out;
    return out;
  }
  render(count) {
    const out = new Float32Array(count * 2);
    for (let i = 0; i < count; i++) {
      let left = 0;
      let right = 0;
      let reverbL = 0;
      let reverbR = 0;
      let prev = 0;
      if (this.enabled && !this.muted) {
        for (let v = 0; v < 24; v++) {
          const voice = this.voices[v];
          const sample = this.voiceSample(voice, prev);
          prev = sample;
          const vl = (sample * s16(voice.volL)) / 16384;
          const vr = (sample * s16(voice.volR)) / 16384;
          left += vl;
          right += vr;
          if (this.reverbMode & (1 << v)) {
            reverbL += vl;
            reverbR += vr;
          }
        }
        if (this.cdQueue.length >= 2) {
          const cdL = this.cdQueue.shift();
          const cdR = this.cdQueue.shift();
          left += (cdL * s16(this.cdVolL)) / 16384;
          right += (cdR * s16(this.cdVolR)) / 16384;
          if (this.control & 4) {
            reverbL += cdL;
            reverbR += cdR;
          }
        }
      } else if (this.cdQueue.length >= 2) {
        this.cdQueue.shift();
        this.cdQueue.shift();
      }
      const wet = this.processReverb(reverbL, reverbR);
      left += (wet[0] * s16(this.reverbVolL)) / 16384;
      right += (wet[1] * s16(this.reverbVolR)) / 16384;
      left = (left * s16(this.mainVolL)) / 16384;
      right = (right * s16(this.mainVolR)) / 16384;
      out[i * 2] = clamp(left / 32768, -1, 1);
      out[i * 2 + 1] = clamp(right / 32768, -1, 1);
    }
    return out;
  }
  processReverb(inL, inR) {
    const bufL = this.reverbBufferL;
    const bufR = this.reverbBufferR;
    const pos = this.reverbPos;
    const taps = [1557, 1617, 1491, 1422, 1277, 1356, 1188, 1116];
    let outL = 0;
    let outR = 0;
    for (const tap of taps) {
      const idx = (pos - tap + bufL.length) % bufL.length;
      outL += bufL[idx] * 0.125;
      outR += bufR[idx] * 0.125;
    }
    const allpass = 225;
    const apIdx = (pos - allpass + bufL.length) % bufL.length;
    const wetL = outL * 0.84 + inL;
    const wetR = outR * 0.84 + inR;
    bufL[pos] = wetL * 0.5 + bufL[apIdx] * 0.2;
    bufR[pos] = wetR * 0.5 + bufR[apIdx] * 0.2;
    this.reverbPos = (pos + 1) % bufL.length;
    return [outL, outR];
  }
  read(offset, size) {
    const v = this.read16(offset & ~1);
    if (size === 1) return (v >> ((offset & 1) * 8)) & 0xff;
    if (size === 4) return (v | (this.read16((offset + 2) & ~1) << 16)) >>> 0;
    return v;
  }
  write(offset, size, value) {
    if (size === 4) {
      this.write16(offset & ~1, value & 0xffff);
      this.write16((offset + 2) & ~1, (value >> 16) & 0xffff);
      return;
    }
    if (size === 1) {
      const old = this.read16(offset & ~1);
      const shift = (offset & 1) * 8;
      const merged = (old & ~(0xff << shift)) | ((value & 0xff) << shift);
      this.write16(offset & ~1, merged);
      return;
    }
    this.write16(offset & ~1, value & 0xffff);
  }
  read16(offset) {
    if (offset < 0x180) {
      const voice = this.voices[Math.floor(offset / 16)];
      const reg = offset % 16;
      switch (reg) {
        case 0: return voice.volL & 0xffff;
        case 2: return voice.volR & 0xffff;
        case 4: return voice.pitch & 0xffff;
        case 6: return (voice.startAddr >> 3) & 0xffff;
        case 8: return voice.adsrLo & 0xffff;
        case 10: return voice.adsrHi & 0xffff;
        case 12: return voice.envelope & 0xffff;
        case 14: return (voice.repeatAddr >> 3) & 0xffff;
        default: return 0;
      }
    }
    switch (offset) {
      case 0x180: return this.mainVolL & 0xffff;
      case 0x182: return this.mainVolR & 0xffff;
      case 0x184: return this.reverbVolL & 0xffff;
      case 0x186: return this.reverbVolR & 0xffff;
      case 0x188: return this.keyOnReg & 0xffff;
      case 0x18a: return (this.keyOnReg >> 16) & 0xff;
      case 0x18c: return this.keyOffReg & 0xffff;
      case 0x18e: return (this.keyOffReg >> 16) & 0xff;
      case 0x190: return this.pitchMod & 0xffff;
      case 0x192: return (this.pitchMod >> 16) & 0xff;
      case 0x194: return this.noiseMode & 0xffff;
      case 0x196: return (this.noiseMode >> 16) & 0xff;
      case 0x198: return this.reverbMode & 0xffff;
      case 0x19a: return (this.reverbMode >> 16) & 0xff;
      case 0x19c: return this.endFlags & 0xffff;
      case 0x19e: return (this.endFlags >> 16) & 0xff;
      case 0x1a2: return (this.reverbBase >> 3) & 0xffff;
      case 0x1a4: return (this.irqAddr >> 3) & 0xffff;
      case 0x1a6: return (this.transferAddr >> 3) & 0xffff;
      case 0x1a8: {
        const v = this.ram[this.currentAddr & 0x7ffff] |
          (this.ram[(this.currentAddr + 1) & 0x7ffff] << 8);
        this.currentAddr = (this.currentAddr + 2) & 0x7ffff;
        return v;
      }
      case 0x1aa: return this.control & 0xffff;
      case 0x1ac: return (this.currentAddr >> 3) & 0xffff;
      case 0x1ae: return this.status & 0xffff;
      case 0x1b0: return this.cdVolL & 0xffff;
      case 0x1b2: return this.cdVolR & 0xffff;
      case 0x1b4: return this.extVolL & 0xffff;
      case 0x1b6: return this.extVolR & 0xffff;
      default: return 0;
    }
  }
  write16(offset, value) {
    value &= 0xffff;
    if (offset < 0x180) {
      const voice = this.voices[Math.floor(offset / 16)];
      const reg = offset % 16;
      switch (reg) {
        case 0: voice.volL = value; return;
        case 2: voice.volR = value; return;
        case 4: voice.pitch = value & 0x3fff; return;
        case 6: voice.startAddr = (value << 3) & 0x7ffff; return;
        case 8: voice.adsrLo = value; return;
        case 10: voice.adsrHi = value; return;
        case 12: voice.adsrVol = value; voice.envelope = value; return;
        case 14: voice.repeatAddr = (value << 3) & 0x7ffff; return;
        default: return;
      }
    }
    switch (offset) {
      case 0x180: this.mainVolL = value; return;
      case 0x182: this.mainVolR = value; return;
      case 0x184: this.reverbVolL = value; return;
      case 0x186: this.reverbVolR = value; return;
      case 0x188: this.pendingKeyOn = (this.pendingKeyOn || 0) & ~0xffff | value; this.keyOn(this.pendingKeyOn); return;
      case 0x18a: this.pendingKeyOn = ((this.pendingKeyOn || 0) & 0xffff) | ((value & 0xff) << 16); this.keyOn(this.pendingKeyOn); return;
      case 0x18c: this.pendingKeyOff = ((this.pendingKeyOff || 0) & ~0xffff) | value; this.keyOff(this.pendingKeyOff); return;
      case 0x18e: this.pendingKeyOff = ((this.pendingKeyOff || 0) & 0xffff) | ((value & 0xff) << 16); this.keyOff(this.pendingKeyOff); return;
      case 0x190: this.pitchMod = (this.pitchMod & ~0xffff) | value; return;
      case 0x192: this.pitchMod = (this.pitchMod & 0xffff) | ((value & 0xff) << 16); return;
      case 0x194: this.noiseMode = (this.noiseMode & ~0xffff) | value; return;
      case 0x196: this.noiseMode = (this.noiseMode & 0xffff) | ((value & 0xff) << 16); return;
      case 0x198: this.reverbMode = (this.reverbMode & ~0xffff) | value; return;
      case 0x19a: this.reverbMode = (this.reverbMode & 0xffff) | ((value & 0xff) << 16); return;
      case 0x1a2: this.reverbBase = (value << 3) & 0x7ffff; return;
      case 0x1a4: this.irqAddr = (value << 3) & 0x7ffff; return;
      case 0x1a6:
        this.transferAddr = (value << 3) & 0x7ffff;
        this.currentAddr = this.transferAddr;
        return;
      case 0x1a8:
        this.ram[this.currentAddr & 0x7ffff] = value & 0xff;
        this.ram[(this.currentAddr + 1) & 0x7ffff] = (value >> 8) & 0xff;
        this.currentAddr = (this.currentAddr + 2) & 0x7ffff;
        return;
      case 0x1aa:
        this.control = value;
        this.status = (this.status & ~0x3f) | (value & 0x3f);
        if (!(value & 0x8000)) {
          for (const v of this.voices) v.active = false;
        }
        return;
      case 0x1b0: this.cdVolL = value; return;
      case 0x1b2: this.cdVolR = value; return;
      case 0x1b4: this.extVolL = value; return;
      case 0x1b6: this.extVolR = value; return;
      default: return;
    }
  }
  snapshot() {
    return {
      ram: new Uint8Array(this.ram),
      control: this.control,
      mainVolL: this.mainVolL,
      mainVolR: this.mainVolR,
      cdVolL: this.cdVolL,
      cdVolR: this.cdVolR,
      endFlags: this.endFlags,
      voices: this.voices.map((v) => ({
        volL: v.volL, volR: v.volR, pitch: v.pitch, startAddr: v.startAddr,
        adsrLo: v.adsrLo, adsrHi: v.adsrHi, repeatAddr: v.repeatAddr,
        currentAddr: v.currentAddr, active: v.active, envelope: v.envelope,
        envState: v.envState,
      })),
    };
  }
  restore(s) {
    this.ram.set(s.ram);
    this.control = s.control;
    this.mainVolL = s.mainVolL;
    this.mainVolR = s.mainVolR;
    this.cdVolL = s.cdVolL;
    this.cdVolR = s.cdVolR;
    this.endFlags = s.endFlags;
    s.voices.forEach((saved, i) => Object.assign(this.voices[i], saved));
  }
}
