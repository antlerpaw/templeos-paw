import { clamp, dbToGain, gainToDb, nextId } from "./util.mjs";
export function panLawGains(pan, law = "constantPower") {
  const clamped = clamp(pan, -1, 1);
  if (law === "linear") {
    return { left: clamped <= 0 ? 1 : 1 - clamped, right: clamped >= 0 ? 1 : 1 + clamped };
  }
  if (law === "minus3dB") {
    const angle = ((clamped + 1) * Math.PI) / 4;
    return { left: Math.cos(angle) * Math.SQRT2 * 0.7071 * Math.SQRT2 / Math.SQRT2, right: Math.sin(angle) };
  }
  const angle = ((clamped + 1) * Math.PI) / 4;
  return { left: Math.cos(angle), right: Math.sin(angle) };
}
export class LevelMeter {
  constructor({ attackMs = 1, releaseMs = 300, sampleRate = 44100 } = {}) {
    this.sampleRate = sampleRate;
    this.attackCoeff = Math.exp(-1 / ((attackMs / 1000) * sampleRate));
    this.releaseCoeff = Math.exp(-1 / ((releaseMs / 1000) * sampleRate));
    this.peak = 0;
    this.rms = 0;
    this.holdPeak = 0;
    this.clipCount = 0;
  }
  processSample(value) {
    const abs = Math.abs(value);
    const coeff = abs > this.peak ? this.attackCoeff : this.releaseCoeff;
    this.peak = coeff * this.peak + (1 - coeff) * abs;
    this.rms = 0.999 * this.rms + 0.001 * value * value;
    if (abs > this.holdPeak) this.holdPeak = abs;
    if (abs >= 1) this.clipCount += 1;
    return this.peak;
  }
  processBuffer(buffer) {
    for (let i = 0; i < buffer.length; i++) this.processSample(buffer[i]);
    return this.reading();
  }
  reading() {
    return {
      peak: this.peak,
      peakDb: gainToDb(this.peak),
      rms: Math.sqrt(this.rms),
      rmsDb: gainToDb(Math.sqrt(this.rms)),
      holdPeak: this.holdPeak,
      holdDb: gainToDb(this.holdPeak),
      clipped: this.clipCount > 0,
      clipCount: this.clipCount,
    };
  }
  resetHold() {
    this.holdPeak = 0;
    this.clipCount = 0;
  }
  reset() {
    this.peak = 0;
    this.rms = 0;
    this.resetHold();
  }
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
export function normalizeBuffer(buffer, targetPeak = 0.99) {
  const peak = bufferPeak(buffer);
  const out = new Float32Array(buffer.length);
  if (peak === 0) return out;
  const gain = targetPeak / peak;
  for (let i = 0; i < buffer.length; i++) out[i] = buffer[i] * gain;
  return out;
}
export function softClipSample(value, drive = 1) {
  return Math.tanh(value * drive) / Math.tanh(drive);
}
export class MixerChannel {
  constructor({ id = null, name = "channel", gainDb = 0, pan = 0, muted = false, solo = false, color = null } = {}) {
    this.id = id ?? nextId("chan");
    this.name = name;
    this.gainDb = gainDb;
    this.pan = clamp(pan, -1, 1);
    this.muted = muted;
    this.solo = solo;
    this.color = color;
    this.sends = new Map();
    this.meterLeft = new LevelMeter();
    this.meterRight = new LevelMeter();
    this.inserts = [];
  }
  get gain() {
    return dbToGain(this.gainDb);
  }
  setGainDb(db) {
    this.gainDb = clamp(db, -60, 24);
    return this;
  }
  setGainLinear(gain) {
    this.gainDb = gain <= 0 ? -60 : clamp(gainToDb(gain), -60, 24);
    return this;
  }
  setPan(pan) {
    this.pan = clamp(pan, -1, 1);
    return this;
  }
  setSend(busId, levelDb, { preFader = false } = {}) {
    this.sends.set(busId, { busId, levelDb: clamp(levelDb, -60, 12), preFader });
    return this;
  }
  removeSend(busId) {
    return this.sends.delete(busId);
  }
  sendGain(busId) {
    const send = this.sends.get(busId);
    if (!send) return 0;
    return dbToGain(send.levelDb) * (send.preFader ? 1 : this.gain);
  }
  addInsert(effectName, params = {}) {
    const insert = { id: nextId("fx"), effect: effectName, params: { ...params }, bypassed: false };
    this.inserts.push(insert);
    return insert;
  }
  removeInsert(insertId) {
    const before = this.inserts.length;
    this.inserts = this.inserts.filter((insert) => insert.id !== insertId);
    return this.inserts.length !== before;
  }
  moveInsert(insertId, toIndex) {
    const from = this.inserts.findIndex((insert) => insert.id === insertId);
    if (from < 0) throw new RangeError(`moveInsert: unknown insert ${insertId}`);
    const [insert] = this.inserts.splice(from, 1);
    this.inserts.splice(clamp(toIndex, 0, this.inserts.length), 0, insert);
    return this.inserts;
  }
  isAudible(anySolo) {
    if (this.muted) return false;
    if (anySolo && !this.solo) return false;
    return true;
  }
  processStereo(leftIn, rightIn, { anySolo = false } = {}) {
    const length = Math.min(leftIn.length, rightIn.length);
    const left = new Float32Array(length);
    const right = new Float32Array(length);
    if (!this.isAudible(anySolo)) return { left, right };
    const { left: panLeft, right: panRight } = panLawGains(this.pan);
    const gain = this.gain;
    for (let i = 0; i < length; i++) {
      const mono = (leftIn[i] + rightIn[i]) / 2;
      const stereoLeft = leftIn[i] === rightIn[i] ? mono : leftIn[i];
      const stereoRight = leftIn[i] === rightIn[i] ? mono : rightIn[i];
      left[i] = stereoLeft * gain * panLeft * Math.SQRT2;
      right[i] = stereoRight * gain * panRight * Math.SQRT2;
    }
    this.meterLeft.processBuffer(left);
    this.meterRight.processBuffer(right);
    return { left, right };
  }
  processMono(input, options = {}) {
    return this.processStereo(input, input, options);
  }
  meterReading() {
    return { left: this.meterLeft.reading(), right: this.meterRight.reading() };
  }
  toJSON() {
    return {
      id: this.id, name: this.name, gainDb: this.gainDb, pan: this.pan,
      muted: this.muted, solo: this.solo, color: this.color,
      sends: [...this.sends.values()].map((send) => ({ ...send })),
      inserts: this.inserts.map((insert) => ({ ...insert, params: { ...insert.params } })),
    };
  }
  static fromJSON(data) {
    const channel = new MixerChannel(data);
    for (const send of data.sends ?? []) channel.setSend(send.busId, send.levelDb, { preFader: send.preFader });
    channel.inserts = (data.inserts ?? []).map((insert) => ({ ...insert, params: { ...insert.params } }));
    return channel;
  }
}
export class Mixer {
  constructor() {
    this.channels = new Map();
    this.buses = new Map();
    this.master = new MixerChannel({ id: "master", name: "Master" });
    this.masterMeterLeft = new LevelMeter();
    this.masterMeterRight = new LevelMeter();
  }
  addChannel(options = {}) {
    const channel = new MixerChannel(options);
    this.channels.set(channel.id, channel);
    return channel;
  }
  addBus(name, options = {}) {
    const bus = new MixerChannel({ ...options, name });
    bus.isBus = true;
    this.buses.set(bus.id, bus);
    return bus;
  }
  getChannel(id) {
    return this.channels.get(id) ?? this.buses.get(id) ?? (id === "master" ? this.master : null);
  }
  removeChannel(id) {
    return this.channels.delete(id) || this.buses.delete(id);
  }
  get anySolo() {
    for (const channel of this.channels.values()) if (channel.solo) return true;
    return false;
  }
  soloedChannels() {
    return [...this.channels.values()].filter((channel) => channel.solo);
  }
  audibleChannels() {
    const anySolo = this.anySolo;
    return [...this.channels.values()].filter((channel) => channel.isAudible(anySolo));
  }
  clearSolos() {
    for (const channel of this.channels.values()) channel.solo = false;
  }
  mixdown(channelBuffers, { length = null } = {}) {
    let totalLength = length ?? 0;
    if (length === null) {
      for (const buffers of channelBuffers.values()) {
        totalLength = Math.max(totalLength, buffers.left.length, buffers.right.length);
      }
    }
    const busBuffers = new Map();
    for (const busId of this.buses.keys()) {
      busBuffers.set(busId, { left: new Float32Array(totalLength), right: new Float32Array(totalLength) });
    }
    const masterLeft = new Float32Array(totalLength);
    const masterRight = new Float32Array(totalLength);
    const anySolo = this.anySolo;
    for (const [channelId, buffers] of channelBuffers) {
      const channel = this.channels.get(channelId);
      if (!channel) continue;
      const processed = channel.processStereo(buffers.left, buffers.right, { anySolo });
      for (let i = 0; i < totalLength; i++) {
        masterLeft[i] += processed.left[i] ?? 0;
        masterRight[i] += processed.right[i] ?? 0;
      }
      if (!channel.isAudible(anySolo)) continue;
      for (const send of channel.sends.values()) {
        const busBuffer = busBuffers.get(send.busId);
        if (!busBuffer) continue;
        const sendGain = channel.sendGain(send.busId);
        const { left: panLeft, right: panRight } = panLawGains(channel.pan);
        for (let i = 0; i < totalLength; i++) {
          busBuffer.left[i] += (buffers.left[i] ?? 0) * sendGain * panLeft;
          busBuffer.right[i] += (buffers.right[i] ?? 0) * sendGain * panRight;
        }
      }
    }
    const busOutputs = {};
    for (const [busId, buffers] of busBuffers) {
      const bus = this.buses.get(busId);
      const processed = bus.processStereo(buffers.left, buffers.right, { anySolo: false });
      busOutputs[busId] = processed;
      for (let i = 0; i < totalLength; i++) {
        masterLeft[i] += processed.left[i];
        masterRight[i] += processed.right[i];
      }
    }
    const masterGain = this.master.muted ? 0 : this.master.gain;
    const { left: masterPanLeft, right: masterPanRight } = panLawGains(this.master.pan);
    for (let i = 0; i < totalLength; i++) {
      masterLeft[i] *= masterGain * masterPanLeft * Math.SQRT2;
      masterRight[i] *= masterGain * masterPanRight * Math.SQRT2;
    }
    this.masterMeterLeft.processBuffer(masterLeft);
    this.masterMeterRight.processBuffer(masterRight);
    return {
      left: masterLeft, right: masterRight, buses: busOutputs,
      peak: Math.max(bufferPeak(masterLeft), bufferPeak(masterRight)),
      rms: Math.sqrt((bufferRms(masterLeft) ** 2 + bufferRms(masterRight) ** 2) / 2),
    };
  }
  applyMasterLimiter(left, right, ceiling = 0.99) {
    const outLeft = new Float32Array(left.length);
    const outRight = new Float32Array(right.length);
    let gainReductionDb = 0;
    let envelope = 0;
    const release = 0.9995;
    for (let i = 0; i < left.length; i++) {
      const peak = Math.max(Math.abs(left[i]), Math.abs(right[i]));
      envelope = Math.max(peak, envelope * release);
      const gain = envelope > ceiling ? ceiling / envelope : 1;
      if (gain < 1) gainReductionDb = Math.min(gainReductionDb, gainToDb(gain));
      outLeft[i] = left[i] * gain;
      outRight[i] = right[i] * gain;
    }
    return { left: outLeft, right: outRight, gainReductionDb };
  }
  toJSON() {
    return {
      channels: [...this.channels.values()].map((channel) => channel.toJSON()),
      buses: [...this.buses.values()].map((bus) => bus.toJSON()),
      master: this.master.toJSON(),
    };
  }
  static fromJSON(data) {
    const mixer = new Mixer();
    for (const channelData of data.channels ?? []) {
      const channel = MixerChannel.fromJSON(channelData);
      mixer.channels.set(channel.id, channel);
    }
    for (const busData of data.buses ?? []) {
      const bus = MixerChannel.fromJSON(busData);
      bus.isBus = true;
      mixer.buses.set(bus.id, bus);
    }
    if (data.master) mixer.master = MixerChannel.fromJSON(data.master);
    return mixer;
  }
}
export function crossfadeBuffers(a, b, fadeSamples) {
  const length = a.length + b.length - fadeSamples;
  if (fadeSamples < 0 || fadeSamples > Math.min(a.length, b.length)) {
    throw new RangeError(`crossfadeBuffers: fade ${fadeSamples} outside buffer lengths`);
  }
  const out = new Float32Array(length);
  out.set(a.subarray(0, a.length - fadeSamples), 0);
  for (let i = 0; i < fadeSamples; i++) {
    const t = fadeSamples === 1 ? 0.5 : i / (fadeSamples - 1);
    const gainA = Math.cos((t * Math.PI) / 2);
    const gainB = Math.sin((t * Math.PI) / 2);
    out[a.length - fadeSamples + i] = a[a.length - fadeSamples + i] * gainA + b[i] * gainB;
  }
  out.set(b.subarray(fadeSamples), a.length);
  return out;
}
export function applyFade(buffer, { fadeInSamples = 0, fadeOutSamples = 0, curve = "linear" } = {}) {
  const out = new Float32Array(buffer);
  const shape = (t) => (curve === "equalPower" ? Math.sin((t * Math.PI) / 2) : curve === "smooth" ? t * t * (3 - 2 * t) : t);
  for (let i = 0; i < Math.min(fadeInSamples, out.length); i++) {
    out[i] *= shape(fadeInSamples === 1 ? 1 : i / (fadeInSamples - 1));
  }
  for (let i = 0; i < Math.min(fadeOutSamples, out.length); i++) {
    const index = out.length - 1 - i;
    out[index] *= shape(fadeOutSamples === 1 ? 1 : i / (fadeOutSamples - 1));
  }
  return out;
}
export function interleaveStereo(left, right) {
  const length = Math.min(left.length, right.length);
  const out = new Float32Array(length * 2);
  for (let i = 0; i < length; i++) {
    out[i * 2] = left[i];
    out[i * 2 + 1] = right[i];
  }
  return out;
}
export function deinterleaveStereo(interleaved) {
  const frames = Math.floor(interleaved.length / 2);
  const left = new Float32Array(frames);
  const right = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    left[i] = interleaved[i * 2];
    right[i] = interleaved[i * 2 + 1];
  }
  return { left, right };
}
export function monoToStereo(mono) {
  return { left: new Float32Array(mono), right: new Float32Array(mono) };
}
export function stereoToMono(left, right) {
  const length = Math.min(left.length, right.length);
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) out[i] = (left[i] + right[i]) / 2;
  return out;
}
