import { Lfsr, RingBuffer, clamp } from "./util.mjs";
export const APU_SAMPLE_RATE = 32000;
export const BRR_FILTER_COEFFS = Object.freeze([
  Object.freeze([0, 0]),
  Object.freeze([15 / 16, 0]),
  Object.freeze([61 / 32, -15 / 16]),
  Object.freeze([115 / 64, -13 / 16]),
]);
export const ADSR_ATTACK_RATES = Object.freeze([
  0, 2048, 1536, 1280, 1024, 768, 640, 512,
  384, 320, 256, 192, 160, 128, 96, 64,
  48, 40, 32, 24, 20, 16, 12, 10,
  8, 6, 5, 4, 3, 2, 1, 0,
]);
export function decodeBrrBlock(block, previous = [0, 0]) {
  if (block.length < 9) throw new Error("BRR block needs 9 bytes");
  const header = block[0];
  const shift = header >> 4;
  const filter = (header >> 2) & 3;
  const loop = (header & 2) !== 0;
  const end = (header & 1) !== 0;
  const samples = new Int16Array(16);
  let p1 = previous[0];
  let p2 = previous[1];
  const [c1, c2] = BRR_FILTER_COEFFS[filter];
  for (let i = 0; i < 16; i++) {
    const byte = block[1 + (i >> 1)];
    let nibble = i & 1 ? byte & 0x0f : (byte >> 4) & 0x0f;
    if (nibble >= 8) nibble -= 16;
    let value;
    if (shift <= 12) value = (nibble << shift) >> 1;
    else value = nibble < 0 ? -2048 : 0;
    value += Math.round(p1 * c1 + p2 * c2);
    value = clamp(value, -32768, 32767);
    samples[i] = value;
    p2 = p1;
    p1 = value;
  }
  return { samples, shift, filter, loop, end, history: [p1, p2] };
}
export function encodeBrrBlock(samples, options = {}) {
  const shift = clamp(options.shift ?? 8, 0, 12);
  const header = (shift << 4) | (options.loop ? 2 : 0) | (options.end ? 1 : 0);
  const out = new Uint8Array(9);
  out[0] = header;
  for (let i = 0; i < 16; i += 2) {
    const encodeOne = (sample) => {
      let nibble = Math.round((sample * 2) / (1 << shift));
      nibble = clamp(nibble, -8, 7);
      return nibble & 0x0f;
    };
    out[1 + i / 2] = (encodeOne(samples[i] ?? 0) << 4) | encodeOne(samples[i + 1] ?? 0);
  }
  return out;
}
export class Envelope {
  constructor() {
    this.reset();
  }
  reset() {
    this.level = 0;
    this.state = "off";
    this.adsr1 = 0;
    this.adsr2 = 0;
    this.gain = 0;
    this.counter = 0;
  }
  get adsrEnabled() {
    return (this.adsr1 & 0x80) !== 0;
  }
  get attackRate() {
    return this.adsr1 & 0x0f;
  }
  get decayRate() {
    return (this.adsr1 >> 4) & 7;
  }
  get sustainLevel() {
    return ((this.adsr2 >> 5) & 7) + 1;
  }
  get sustainRate() {
    return this.adsr2 & 0x1f;
  }
  keyOn() {
    this.level = 0;
    this.state = "attack";
    this.counter = 0;
  }
  keyOff() {
    if (this.state !== "off") this.state = "release";
  }
  step() {
    if (this.state === "off") return 0;
    if (this.state === "release") {
      this.level = Math.max(0, this.level - 8);
      if (this.level === 0) this.state = "off";
      return this.level;
    }
    if (!this.adsrEnabled) return this.stepGain();
    if (this.state === "attack") {
      const rate = ADSR_ATTACK_RATES[this.attackRate * 2 + 1] || 1;
      this.level = Math.min(0x7ff, this.level + Math.max(1, Math.floor(0x7ff / Math.max(1, rate / 16))));
      if (this.attackRate === 15) this.level = 0x7ff;
      if (this.level >= 0x7ff) this.state = "decay";
    } else if (this.state === "decay") {
      const target = this.sustainLevel * 0x100 - 1;
      const decrement = Math.max(1, (this.level >> 8) + 1) * (this.decayRate + 1);
      this.level = Math.max(target, this.level - decrement);
      if (this.level <= target) this.state = "sustain";
    } else if (this.state === "sustain") {
      const rate = this.sustainRate;
      if (rate > 0) {
        const decrement = Math.max(1, Math.floor((this.level >> 8) / Math.max(1, 32 - rate)));
        this.level = Math.max(0, this.level - decrement);
        if (this.level === 0) this.state = "off";
      }
    }
    return this.level;
  }
  stepGain() {
    const mode = this.gain >> 5;
    if ((this.gain & 0x80) === 0) {
      this.level = (this.gain & 0x7f) << 4;
      this.state = "sustain";
      return this.level;
    }
    const rate = this.gain & 0x1f;
    const step = Math.max(1, 32 - rate);
    if (mode === 4) this.level = Math.max(0, this.level - step * 4);
    else if (mode === 5) this.level = Math.max(0, this.level - Math.max(1, this.level >> 6));
    else if (mode === 6) this.level = Math.min(0x7ff, this.level + step * 4);
    else if (mode === 7) {
      const inc = this.level < 0x600 ? step * 4 : step;
      this.level = Math.min(0x7ff, this.level + inc);
    }
    return this.level;
  }
  snapshot() {
    return { level: this.level, state: this.state, adsr1: this.adsr1, adsr2: this.adsr2, gain: this.gain };
  }
  restore(state) {
    this.level = state.level;
    this.state = state.state;
    this.adsr1 = state.adsr1;
    this.adsr2 = state.adsr2;
    this.gain = state.gain;
  }
}
export class Voice {
  constructor(index) {
    this.index = index;
    this.volumeLeft = 0;
    this.volumeRight = 0;
    this.pitch = 0x1000;
    this.source = 0;
    this.envelope = new Envelope();
    this.active = false;
    this.samplePosition = 0;
    this.blockAddress = 0;
    this.loopAddress = 0;
    this.currentBlock = null;
    this.blockSampleIndex = 0;
    this.history = [0, 0];
    this.interpolationBuffer = [0, 0, 0, 0];
    this.output = 0;
    this.echoEnabled = false;
    this.noiseEnabled = false;
    this.pitchModEnabled = false;
  }
  signedVolume(value) {
    return value >= 128 ? value - 256 : value;
  }
  keyOn(directoryEntry) {
    this.active = true;
    this.blockAddress = directoryEntry.start;
    this.loopAddress = directoryEntry.loop;
    this.samplePosition = 0;
    this.blockSampleIndex = 0;
    this.currentBlock = null;
    this.history = [0, 0];
    this.interpolationBuffer = [0, 0, 0, 0];
    this.envelope.keyOn();
  }
  keyOff() {
    this.envelope.keyOff();
  }
  loadBlock(ram) {
    const block = ram.subarray(this.blockAddress & 0xffff, (this.blockAddress & 0xffff) + 9);
    const padded = new Uint8Array(9);
    padded.set(block);
    const decoded = decodeBrrBlock(padded, this.history);
    this.currentBlock = decoded;
    this.history = decoded.history;
    this.blockSampleIndex = 0;
    return decoded;
  }
  nextRawSample(ram, noiseSample) {
    if (!this.active) return 0;
    if (this.noiseEnabled) return noiseSample * 8192;
    if (!this.currentBlock || this.blockSampleIndex >= 16) {
      const previous = this.currentBlock;
      if (previous && previous.end) {
        if (previous.loop) this.blockAddress = this.loopAddress;
        else {
          this.active = false;
          return 0;
        }
      } else if (previous) {
        this.blockAddress = (this.blockAddress + 9) & 0xffff;
      }
      this.loadBlock(ram);
    }
    const sample = this.currentBlock.samples[this.blockSampleIndex++];
    return sample;
  }
  renderSample(ram, noiseSample, pitchModInput = 0) {
    if (!this.active && this.envelope.state === "off") {
      this.output = 0;
      return { left: 0, right: 0, raw: 0 };
    }
    let pitch = this.pitch & 0x3fff;
    if (this.pitchModEnabled) pitch = clamp(pitch + Math.floor(pitchModInput / 256), 0, 0x3fff);
    const step = pitch / 0x1000;
    this.samplePosition += step;
    let raw = this.interpolationBuffer[3];
    while (this.samplePosition >= 1) {
      this.samplePosition -= 1;
      raw = this.nextRawSample(ram, noiseSample);
      this.interpolationBuffer.shift();
      this.interpolationBuffer.push(raw);
    }
    const fraction = this.samplePosition;
    const [s0, s1, s2, s3] = this.interpolationBuffer;
    const interpolated = s2 + 0.5 * fraction * (s3 - s1 + fraction * (2 * s1 - 5 * s2 + 4 * s3 - s0 + fraction * (3 * (s2 - s3) + s3 - s0)));
    const envLevel = this.envelope.step();
    const scaled = Math.floor((interpolated * envLevel) / 0x7ff);
    this.output = scaled;
    const left = Math.floor((scaled * this.signedVolume(this.volumeLeft)) / 128);
    const right = Math.floor((scaled * this.signedVolume(this.volumeRight)) / 128);
    return { left, right, raw: scaled };
  }
  snapshot() {
    return {
      volumeLeft: this.volumeLeft,
      volumeRight: this.volumeRight,
      pitch: this.pitch,
      source: this.source,
      active: this.active,
      samplePosition: this.samplePosition,
      blockAddress: this.blockAddress,
      loopAddress: this.loopAddress,
      blockSampleIndex: this.blockSampleIndex,
      history: [...this.history],
      envelope: this.envelope.snapshot(),
      echoEnabled: this.echoEnabled,
      noiseEnabled: this.noiseEnabled,
      pitchModEnabled: this.pitchModEnabled,
    };
  }
  restore(state) {
    this.volumeLeft = state.volumeLeft;
    this.volumeRight = state.volumeRight;
    this.pitch = state.pitch;
    this.source = state.source;
    this.active = state.active;
    this.samplePosition = state.samplePosition;
    this.blockAddress = state.blockAddress;
    this.loopAddress = state.loopAddress;
    this.blockSampleIndex = state.blockSampleIndex;
    this.history = [...state.history];
    this.envelope.restore(state.envelope);
    this.echoEnabled = state.echoEnabled;
    this.noiseEnabled = state.noiseEnabled;
    this.pitchModEnabled = state.pitchModEnabled;
    this.currentBlock = null;
  }
}
export class Apu {
  constructor() {
    this.ram = new Uint8Array(0x10000);
    this.dsp = new Uint8Array(0x80);
    this.voices = Array.from({ length: 8 }, (_, i) => new Voice(i));
    this.portsFromCpu = new Uint8Array(4);
    this.portsToCpu = new Uint8Array(4);
    this.noise = new Lfsr(0x7fff);
    this.echoLeft = new RingBuffer(APU_SAMPLE_RATE);
    this.echoRight = new RingBuffer(APU_SAMPLE_RATE);
    this.reset();
  }
  reset() {
    this.ram.fill(0);
    this.dsp.fill(0);
    for (const voice of this.voices) {
      voice.active = false;
      voice.envelope.reset();
      voice.volumeLeft = 0;
      voice.volumeRight = 0;
      voice.pitch = 0x1000;
    }
    this.portsFromCpu.fill(0);
    this.portsToCpu.set([0xaa, 0xbb, 0, 0]);
    this.mainVolumeLeft = 0;
    this.mainVolumeRight = 0;
    this.echoVolumeLeft = 0;
    this.echoVolumeRight = 0;
    this.keyOnMask = 0;
    this.keyOffMask = 0;
    this.echoEnableMask = 0;
    this.noiseEnableMask = 0;
    this.pitchModMask = 0;
    this.sampleDirectoryPage = 0;
    this.echoBufferPage = 0;
    this.echoDelay = 0;
    this.echoFeedback = 0;
    this.firCoefficients = new Int8Array(8);
    this.noiseClock = 0;
    this.muted = false;
    this.echoWriteEnabled = true;
    this.resetFlag = false;
    this.endFlags = 0;
    this.sampleCounter = 0;
    this.echoLeft.clear();
    this.echoRight.clear();
    this.noise.reset();
  }
  directoryEntry(source) {
    const base = ((this.sampleDirectoryPage << 8) + source * 4) & 0xffff;
    return {
      start: this.ram[base] | (this.ram[base + 1] << 8),
      loop: this.ram[base + 2] | (this.ram[base + 3] << 8),
    };
  }
  setDirectoryEntry(source, start, loop) {
    const base = ((this.sampleDirectoryPage << 8) + source * 4) & 0xffff;
    this.ram[base] = start & 0xff;
    this.ram[base + 1] = (start >> 8) & 0xff;
    this.ram[base + 2] = loop & 0xff;
    this.ram[base + 3] = (loop >> 8) & 0xff;
  }
  loadSample(source, brrBytes, address, loopOffset = 0) {
    this.ram.set(brrBytes.subarray(0, 0x10000 - address), address);
    this.setDirectoryEntry(source, address, address + loopOffset);
  }
  writeDsp(reg, value) {
    const r = reg & 0x7f;
    const v = value & 0xff;
    this.dsp[r] = v;
    if (r < 0x80 && (r & 0x0f) < 0x0a && r < 0x80) {
      const voiceIndex = r >> 4;
      if (voiceIndex < 8) this.writeVoiceRegister(voiceIndex, r & 0x0f, v);
    }
    switch (r) {
      case 0x0c:
        this.mainVolumeLeft = v;
        break;
      case 0x1c:
        this.mainVolumeRight = v;
        break;
      case 0x2c:
        this.echoVolumeLeft = v;
        break;
      case 0x3c:
        this.echoVolumeRight = v;
        break;
      case 0x4c:
        this.keyOn(v);
        break;
      case 0x5c:
        this.keyOff(v);
        break;
      case 0x6c:
        this.resetFlag = (v & 0x80) !== 0;
        this.muted = (v & 0x40) !== 0;
        this.echoWriteEnabled = (v & 0x20) === 0;
        this.noiseClock = v & 0x1f;
        if (this.resetFlag) this.endFlags = 0;
        break;
      case 0x7c:
        this.endFlags = 0;
        break;
      case 0x0d:
        this.echoFeedback = v >= 128 ? v - 256 : v;
        break;
      case 0x2d:
        this.pitchModMask = v;
        this.applyVoiceMasks();
        break;
      case 0x3d:
        this.noiseEnableMask = v;
        this.applyVoiceMasks();
        break;
      case 0x4d:
        this.echoEnableMask = v;
        this.applyVoiceMasks();
        break;
      case 0x5d:
        this.sampleDirectoryPage = v;
        break;
      case 0x6d:
        this.echoBufferPage = v;
        break;
      case 0x7d:
        this.echoDelay = v & 0x0f;
        break;
      default:
        if ((r & 0x0f) === 0x0f) {
          const tap = r >> 4;
          this.firCoefficients[tap] = v >= 128 ? v - 256 : v;
        }
        break;
    }
  }
  writeVoiceRegister(voiceIndex, reg, value) {
    const voice = this.voices[voiceIndex];
    switch (reg) {
      case 0x0:
        voice.volumeLeft = value;
        break;
      case 0x1:
        voice.volumeRight = value;
        break;
      case 0x2:
        voice.pitch = (voice.pitch & 0x3f00) | value;
        break;
      case 0x3:
        voice.pitch = (voice.pitch & 0x00ff) | ((value & 0x3f) << 8);
        break;
      case 0x4:
        voice.source = value;
        break;
      case 0x5:
        voice.envelope.adsr1 = value;
        break;
      case 0x6:
        voice.envelope.adsr2 = value;
        break;
      case 0x7:
        voice.envelope.gain = value;
        break;
      default:
        break;
    }
  }
  readDsp(reg) {
    const r = reg & 0x7f;
    if ((r & 0x0f) === 0x08 && r < 0x80) {
      const voice = this.voices[r >> 4];
      return voice ? (voice.envelope.level >> 4) & 0xff : 0;
    }
    if ((r & 0x0f) === 0x09 && r < 0x80) {
      const voice = this.voices[r >> 4];
      return voice ? clamp(Math.floor(voice.output / 256), -128, 127) & 0xff : 0;
    }
    if (r === 0x7c) return this.endFlags;
    return this.dsp[r];
  }
  applyVoiceMasks() {
    for (let i = 0; i < 8; i++) {
      this.voices[i].echoEnabled = (this.echoEnableMask & (1 << i)) !== 0;
      this.voices[i].noiseEnabled = (this.noiseEnableMask & (1 << i)) !== 0;
      this.voices[i].pitchModEnabled = i > 0 && (this.pitchModMask & (1 << i)) !== 0;
    }
  }
  keyOn(mask) {
    this.keyOnMask = mask;
    for (let i = 0; i < 8; i++) {
      if (mask & (1 << i)) {
        const voice = this.voices[i];
        voice.keyOn(this.directoryEntry(voice.source));
        this.endFlags &= ~(1 << i);
      }
    }
  }
  keyOff(mask) {
    this.keyOffMask = mask;
    for (let i = 0; i < 8; i++) {
      if (mask & (1 << i)) this.voices[i].keyOff();
    }
  }
  writePort(index, value) {
    this.portsFromCpu[index & 3] = value & 0xff;
    this.portsToCpu[index & 3] = value & 0xff;
  }
  readPort(index) {
    return this.portsToCpu[index & 3];
  }
  signedByte(value) {
    return value >= 128 ? value - 256 : value;
  }
  echoDelaySamples() {
    return this.echoDelay * 512;
  }
  firEcho(buffer) {
    let sum = 0;
    for (let tap = 0; tap < 8; tap++) {
      sum += buffer.readDelayed(tap) * this.firCoefficients[tap];
    }
    return Math.floor(sum / 128);
  }
  renderSample() {
    const noiseSample = this.noise.nextSample();
    let left = 0;
    let right = 0;
    let echoInLeft = 0;
    let echoInRight = 0;
    let previousRaw = 0;
    for (let i = 0; i < 8; i++) {
      const voice = this.voices[i];
      const wasActive = voice.active;
      const rendered = voice.renderSample(this.ram, noiseSample, previousRaw);
      previousRaw = rendered.raw;
      left += rendered.left;
      right += rendered.right;
      if (voice.echoEnabled) {
        echoInLeft += rendered.left;
        echoInRight += rendered.right;
      }
      if (wasActive && !voice.active) this.endFlags |= 1 << i;
    }
    const delay = this.echoDelaySamples();
    let echoLeftOut = 0;
    let echoRightOut = 0;
    if (delay > 0 || this.echoDelay === 0) {
      echoLeftOut = this.firEcho(this.echoLeft);
      echoRightOut = this.firEcho(this.echoRight);
    }
    if (this.echoWriteEnabled) {
      const feedbackLeft = echoInLeft + Math.floor((echoLeftOut * this.echoFeedback) / 128);
      const feedbackRight = echoInRight + Math.floor((echoRightOut * this.echoFeedback) / 128);
      this.echoLeft.push(clamp(feedbackLeft, -32768, 32767));
      this.echoRight.push(clamp(feedbackRight, -32768, 32767));
    } else {
      this.echoLeft.push(0);
      this.echoRight.push(0);
    }
    left += Math.floor((echoLeftOut * this.signedByte(this.echoVolumeLeft)) / 128);
    right += Math.floor((echoRightOut * this.signedByte(this.echoVolumeRight)) / 128);
    left = Math.floor((left * this.signedByte(this.mainVolumeLeft)) / 128);
    right = Math.floor((right * this.signedByte(this.mainVolumeRight)) / 128);
    if (this.muted) {
      left = 0;
      right = 0;
    }
    this.sampleCounter++;
    return {
      left: clamp(left, -32768, 32767),
      right: clamp(right, -32768, 32767),
    };
  }
  renderSamples(count) {
    const left = new Int16Array(count);
    const right = new Int16Array(count);
    for (let i = 0; i < count; i++) {
      const sample = this.renderSample();
      left[i] = sample.left;
      right[i] = sample.right;
    }
    return { left, right, sampleRate: APU_SAMPLE_RATE };
  }
  renderInterleaved(count) {
    const out = new Int16Array(count * 2);
    for (let i = 0; i < count; i++) {
      const sample = this.renderSample();
      out[i * 2] = sample.left;
      out[i * 2 + 1] = sample.right;
    }
    return out;
  }
  activeVoiceCount() {
    return this.voices.filter((voice) => voice.active).length;
  }
  snapshot() {
    return {
      ram: Array.from(this.ram),
      dsp: Array.from(this.dsp),
      voices: this.voices.map((voice) => voice.snapshot()),
      portsFromCpu: Array.from(this.portsFromCpu),
      portsToCpu: Array.from(this.portsToCpu),
      mainVolumeLeft: this.mainVolumeLeft,
      mainVolumeRight: this.mainVolumeRight,
      echoVolumeLeft: this.echoVolumeLeft,
      echoVolumeRight: this.echoVolumeRight,
      echoEnableMask: this.echoEnableMask,
      noiseEnableMask: this.noiseEnableMask,
      pitchModMask: this.pitchModMask,
      sampleDirectoryPage: this.sampleDirectoryPage,
      echoBufferPage: this.echoBufferPage,
      echoDelay: this.echoDelay,
      echoFeedback: this.echoFeedback,
      firCoefficients: Array.from(this.firCoefficients),
      muted: this.muted,
      endFlags: this.endFlags,
      sampleCounter: this.sampleCounter,
    };
  }
  restore(state) {
    this.ram.set(state.ram);
    this.dsp.set(state.dsp);
    state.voices.forEach((saved, i) => this.voices[i].restore(saved));
    this.portsFromCpu.set(state.portsFromCpu);
    this.portsToCpu.set(state.portsToCpu);
    this.mainVolumeLeft = state.mainVolumeLeft;
    this.mainVolumeRight = state.mainVolumeRight;
    this.echoVolumeLeft = state.echoVolumeLeft;
    this.echoVolumeRight = state.echoVolumeRight;
    this.echoEnableMask = state.echoEnableMask;
    this.noiseEnableMask = state.noiseEnableMask;
    this.pitchModMask = state.pitchModMask;
    this.sampleDirectoryPage = state.sampleDirectoryPage;
    this.echoBufferPage = state.echoBufferPage;
    this.echoDelay = state.echoDelay;
    this.echoFeedback = state.echoFeedback;
    this.firCoefficients.set(state.firCoefficients);
    this.muted = state.muted;
    this.endFlags = state.endFlags;
    this.sampleCounter = state.sampleCounter;
    this.applyVoiceMasks();
  }
}
export function sineBrrSample(frequency = 440, blocks = 8, amplitude = 12000) {
  const bytes = [];
  const totalSamples = blocks * 16;
  for (let block = 0; block < blocks; block++) {
    const samples = [];
    for (let i = 0; i < 16; i++) {
      const t = (block * 16 + i) / APU_SAMPLE_RATE;
      samples.push(Math.round(Math.sin(2 * Math.PI * frequency * t) * amplitude));
    }
    const encoded = encodeBrrBlock(samples, {
      shift: 10,
      loop: block === blocks - 1,
      end: block === blocks - 1,
    });
    bytes.push(...encoded);
  }
  return { bytes: Uint8Array.from(bytes), totalSamples };
}
