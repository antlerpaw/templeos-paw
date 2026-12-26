import { AdsrEnvelope, Biquad, clamp, interpolateCubic, interpolateLinear, lerp } from "./dsp.mjs";
import { midiNoteToFrequency } from "./midi.mjs";
export class SampleZone {
  constructor(params) {
    if (!params || !params.buffer) throw new Error("zone requires a buffer");
    this.id = params.id ?? "zone-" + Math.random().toString(36).slice(2, 8);
    this.buffer = params.buffer instanceof Float32Array ? params.buffer : new Float32Array(params.buffer);
    this.rootNote = params.rootNote ?? 60;
    this.keyLow = params.keyLow ?? 0;
    this.keyHigh = params.keyHigh ?? 127;
    this.velLow = params.velLow ?? 1;
    this.velHigh = params.velHigh ?? 127;
    this.sampleRate = params.sampleRate ?? 44100;
    this.startSample = params.startSample ?? 0;
    this.endSample = params.endSample ?? this.buffer.length;
    this.loopStart = params.loopStart ?? null;
    this.loopEnd = params.loopEnd ?? null;
    this.loopMode = params.loopMode ?? (this.loopStart !== null ? "forward" : "none");
    this.loopCrossfadeSamples = params.loopCrossfadeSamples ?? 0;
    this.gainDb = params.gainDb ?? 0;
    this.pan = clamp(params.pan ?? 0, -1, 1);
    this.tuneCents = params.tuneCents ?? 0;
    this.oneShot = params.oneShot ?? false;
    this.validate();
  }
  validate() {
    if (this.keyLow > this.keyHigh) throw new RangeError("keyLow must not exceed keyHigh");
    if (this.velLow > this.velHigh) throw new RangeError("velLow must not exceed velHigh");
    if (this.startSample < 0 || this.endSample > this.buffer.length) throw new RangeError("sample range outside buffer");
    if (this.startSample >= this.endSample) throw new RangeError("startSample must be before endSample");
    if (this.loopMode !== "none") {
      if (this.loopStart === null || this.loopEnd === null) throw new Error("loop mode requires loop points");
      if (this.loopStart < this.startSample || this.loopEnd > this.endSample) throw new RangeError("loop points outside sample range");
      if (this.loopStart >= this.loopEnd) throw new RangeError("loopStart must be before loopEnd");
    }
    return true;
  }
  matches(note, velocity) {
    return note >= this.keyLow && note <= this.keyHigh && velocity >= this.velLow && velocity <= this.velHigh;
  }
  playbackRatio(note, sampleRate) {
    const semitones = note - this.rootNote + this.tuneCents / 100;
    return Math.pow(2, semitones / 12) * (this.sampleRate / sampleRate);
  }
  durationSeconds(note, sampleRate) {
    const ratio = this.playbackRatio(note, sampleRate);
    return (this.endSample - this.startSample) / (sampleRate * ratio);
  }
  toJSON() {
    return {
      id: this.id, rootNote: this.rootNote, keyLow: this.keyLow, keyHigh: this.keyHigh,
      velLow: this.velLow, velHigh: this.velHigh, sampleRate: this.sampleRate,
      startSample: this.startSample, endSample: this.endSample,
      loopStart: this.loopStart, loopEnd: this.loopEnd, loopMode: this.loopMode,
      loopCrossfadeSamples: this.loopCrossfadeSamples, gainDb: this.gainDb,
      pan: this.pan, tuneCents: this.tuneCents, oneShot: this.oneShot,
      bufferLength: this.buffer.length,
    };
  }
}
export function findZeroCrossing(buffer, position, searchRadius = 512) {
  const start = Math.max(1, Math.round(position) - searchRadius);
  const end = Math.min(buffer.length - 1, Math.round(position) + searchRadius);
  let best = Math.round(position);
  let bestDistance = Infinity;
  for (let i = start; i <= end; i++) {
    if ((buffer[i - 1] <= 0 && buffer[i] >= 0) || (buffer[i - 1] >= 0 && buffer[i] <= 0)) {
      const distance = Math.abs(i - position);
      if (distance < bestDistance) { bestDistance = distance; best = i; }
    }
  }
  return best;
}
export function autoLoopPoints(buffer, options = {}) {
  const startFraction = options.startFraction ?? 0.25;
  const endFraction = options.endFraction ?? 0.85;
  const rawStart = Math.floor(buffer.length * startFraction);
  const rawEnd = Math.floor(buffer.length * endFraction);
  const loopStart = findZeroCrossing(buffer, rawStart, options.searchRadius ?? 1024);
  let loopEnd = findZeroCrossing(buffer, rawEnd, options.searchRadius ?? 1024);
  if (loopEnd <= loopStart + 16) loopEnd = Math.min(buffer.length - 1, loopStart + 1024);
  return { loopStart, loopEnd };
}
export function sliceBuffer(buffer, sliceCount) {
  if (!Number.isInteger(sliceCount) || sliceCount < 1) throw new RangeError("sliceCount must be positive integer");
  const slices = [];
  const sliceLength = Math.floor(buffer.length / sliceCount);
  for (let i = 0; i < sliceCount; i++) {
    const start = i * sliceLength;
    const end = i === sliceCount - 1 ? buffer.length : start + sliceLength;
    slices.push({ index: i, startSample: start, endSample: end, buffer: buffer.slice(start, end) });
  }
  return slices;
}
export function detectTransients(buffer, sampleRate, options = {}) {
  const threshold = options.threshold ?? 0.35;
  const minGapSamples = Math.round(((options.minGapMs ?? 60) / 1000) * sampleRate);
  const windowSamples = Math.max(16, Math.round(0.005 * sampleRate));
  const transients = [];
  let previousEnergy = 0;
  let lastTransient = -minGapSamples;
  for (let i = 0; i + windowSamples < buffer.length; i += windowSamples) {
    let energy = 0;
    for (let j = 0; j < windowSamples; j++) energy += buffer[i + j] * buffer[i + j];
    energy /= windowSamples;
    const ratio = previousEnergy > 1e-9 ? energy / previousEnergy : energy > threshold ? 99 : 0;
    if (energy > threshold * threshold * 0.1 && ratio > 4 && i - lastTransient >= minGapSamples) {
      transients.push(i);
      lastTransient = i;
    }
    previousEnergy = Math.max(energy, previousEnergy * 0.7);
  }
  return transients;
}
export class SamplerVoice {
  constructor(sampleRate, zone, note, velocity, options = {}) {
    this.sampleRate = sampleRate;
    this.zone = zone;
    this.note = note;
    this.velocity = velocity;
    this.position = zone.startSample;
    this.ratio = zone.playbackRatio(note, sampleRate) * Math.pow(2, (options.pitchBendSemitones ?? 0) / 12);
    this.envelope = new AdsrEnvelope(sampleRate, options.envelope ?? { attack: 0.003, decay: 0.08, sustain: 0.85, release: 0.18 });
    this.envelope.noteOn(velocity / 127);
    this.filter = new Biquad(sampleRate);
    this.filter.design("lowpass", options.cutoffHz ?? 16000, options.resonanceQ ?? 0.7);
    this.direction = 1;
    this.finished = false;
    this.released = false;
    this.age = options.age ?? 0;
    this.interpolation = options.interpolation ?? "cubic";
  }
  noteOff() {
    if (!this.zone.oneShot) {
      this.released = true;
      this.envelope.noteOff();
    }
  }
  isActive() {
    return !this.finished && this.envelope.isActive();
  }
  readSample(position) {
    const buffer = this.zone.buffer;
    if (position < 0 || position >= buffer.length) return 0;
    const value = this.interpolation === "linear"
      ? interpolateLinear(buffer, position)
      : interpolateCubic(buffer, position);
    const crossfade = this.zone.loopCrossfadeSamples;
    if (crossfade > 0 && this.zone.loopMode === "forward" && this.zone.loopEnd !== null) {
      const distanceToEnd = this.zone.loopEnd - position;
      if (distanceToEnd >= 0 && distanceToEnd < crossfade) {
        const t = 1 - distanceToEnd / crossfade;
        const loopPos = this.zone.loopStart + (crossfade - distanceToEnd);
        const loopValue = interpolateCubic(buffer, Math.min(loopPos, buffer.length - 1));
        return value * Math.cos(t * Math.PI * 0.5) + loopValue * Math.sin(t * Math.PI * 0.5);
      }
    }
    return value;
  }
  advancePosition() {
    const zone = this.zone;
    this.position += this.ratio * this.direction;
    if (zone.loopMode === "forward" && !this.released) {
      if (this.position >= zone.loopEnd) {
        const loopLength = zone.loopEnd - zone.loopStart;
        this.position = zone.loopStart + ((this.position - zone.loopStart) % loopLength);
      }
    } else if (zone.loopMode === "pingpong" && !this.released) {
      if (this.position >= zone.loopEnd) {
        this.position = zone.loopEnd - (this.position - zone.loopEnd);
        this.direction = -1;
      } else if (this.position <= zone.loopStart && this.direction < 0) {
        this.position = zone.loopStart + (zone.loopStart - this.position);
        this.direction = 1;
      }
    } else if (this.position >= zone.endSample) {
      this.finished = true;
    }
  }
  next() {
    if (this.finished) return 0;
    const raw = this.readSample(this.position);
    this.advancePosition();
    const gain = Math.pow(10, this.zone.gainDb / 20);
    const filtered = this.filter.process(raw * gain);
    const env = this.envelope.next();
    if (!this.envelope.isActive()) this.finished = true;
    return filtered * env;
  }
  nextStereo() {
    const mono = this.next();
    const angle = ((this.zone.pan + 1) * Math.PI) / 4;
    return { left: mono * Math.cos(angle) * Math.SQRT2 * 0.7071, right: mono * Math.sin(angle) * Math.SQRT2 * 0.7071 };
  }
  render(length) {
    const out = new Float32Array(length);
    for (let i = 0; i < length; i++) out[i] = this.next();
    return out;
  }
}
export class Sampler {
  constructor(sampleRate, options = {}) {
    this.sampleRate = sampleRate;
    this.zones = [];
    this.voices = [];
    this.maxVoices = options.maxVoices ?? 32;
    this.voiceAge = 0;
    this.envelope = options.envelope ?? { attack: 0.003, decay: 0.08, sustain: 0.85, release: 0.18 };
    this.cutoffHz = options.cutoffHz ?? 16000;
    this.resonanceQ = options.resonanceQ ?? 0.7;
    this.velocityCurve = options.velocityCurve ?? "linear";
    this.chokeGroups = new Map();
    this.roundRobinCounters = new Map();
  }
  addZone(params) {
    const zone = params instanceof SampleZone ? params : new SampleZone({ sampleRate: this.sampleRate, ...params });
    this.zones.push(zone);
    return zone;
  }
  removeZone(id) {
    const before = this.zones.length;
    this.zones = this.zones.filter((z) => z.id !== id);
    return this.zones.length !== before;
  }
  zonesFor(note, velocity) {
    return this.zones.filter((zone) => zone.matches(note, velocity));
  }
  applyVelocityCurve(velocity) {
    const normalized = clamp(velocity / 127, 0, 1);
    let shaped;
    if (this.velocityCurve === "linear") shaped = normalized;
    else if (this.velocityCurve === "soft") shaped = Math.pow(normalized, 0.6);
    else if (this.velocityCurve === "hard") shaped = Math.pow(normalized, 1.7);
    else if (this.velocityCurve === "fixed") shaped = 0.85;
    else throw new Error("unknown velocity curve " + this.velocityCurve);
    return Math.max(1, Math.round(shaped * 127));
  }
  noteOn(note, velocity = 96, options = {}) {
    const shapedVelocity = this.applyVelocityCurve(velocity);
    let matching = this.zonesFor(note, shapedVelocity);
    if (matching.length === 0) return [];
    if (options.roundRobin && matching.length > 1) {
      const key = note + ":" + Math.floor(shapedVelocity / 32);
      const counter = this.roundRobinCounters.get(key) ?? 0;
      matching = [matching[counter % matching.length]];
      this.roundRobinCounters.set(key, counter + 1);
    }
    if (options.chokeGroup !== undefined) {
      const previous = this.chokeGroups.get(options.chokeGroup) ?? [];
      for (const voice of previous) if (voice.isActive()) voice.noteOff();
      this.chokeGroups.set(options.chokeGroup, []);
    }
    const started = [];
    for (const zone of matching) {
      if (this.voices.filter((v) => v.isActive()).length >= this.maxVoices) this.stealVoice();
      const voice = new SamplerVoice(this.sampleRate, zone, note, shapedVelocity, {
        envelope: this.envelope, cutoffHz: this.cutoffHz,
        resonanceQ: this.resonanceQ, age: ++this.voiceAge,
        pitchBendSemitones: options.pitchBendSemitones ?? 0,
      });
      this.voices.push(voice);
      started.push(voice);
      if (options.chokeGroup !== undefined) this.chokeGroups.get(options.chokeGroup).push(voice);
    }
    return started;
  }
  stealVoice() {
    const active = this.voices.filter((v) => v.isActive());
    if (active.length === 0) return null;
    const oldest = active.reduce((a, b) => (a.age < b.age ? a : b), active[0]);
    oldest.finished = true;
    oldest.envelope.stage = "idle";
    return oldest;
  }
  noteOff(note) {
    let count = 0;
    for (const voice of this.voices) {
      if (voice.note === note && voice.isActive()) { voice.noteOff(); count++; }
    }
    return count;
  }
  allNotesOff() {
    for (const voice of this.voices) voice.noteOff();
  }
  activeVoiceCount() {
    return this.voices.filter((v) => v.isActive()).length;
  }
  pruneVoices() {
    this.voices = this.voices.filter((v) => v.isActive());
    return this.voices.length;
  }
  next() {
    let sum = 0;
    for (const voice of this.voices) sum += voice.next();
    return sum;
  }
  render(length) {
    const out = new Float32Array(length);
    for (let i = 0; i < length; i++) out[i] = this.next();
    this.pruneVoices();
    return out;
  }
  renderStereo(length) {
    const left = new Float32Array(length);
    const right = new Float32Array(length);
    for (let i = 0; i < length; i++) {
      for (const voice of this.voices) {
        const stereo = voice.nextStereo();
        left[i] += stereo.left;
        right[i] += stereo.right;
      }
    }
    this.pruneVoices();
    return { left, right };
  }
  renderNote(note, velocity, lengthSamples, gateSamples) {
    this.noteOn(note, velocity);
    const out = new Float32Array(lengthSamples);
    for (let i = 0; i < lengthSamples; i++) {
      if (gateSamples !== undefined && i === gateSamples) this.noteOff(note);
      out[i] = this.next();
    }
    return out;
  }
}
export function buildMultisample(buffer, sampleRate, options = {}) {
  const rootNotes = options.rootNotes ?? [36, 48, 60, 72, 84];
  const velocityLayers = options.velocityLayers ?? [[1, 64], [65, 127]];
  const zones = [];
  rootNotes.forEach((root, index) => {
    const keyLow = index === 0 ? 0 : Math.floor((rootNotes[index - 1] + root) / 2) + 1;
    const keyHigh = index === rootNotes.length - 1 ? 127 : Math.floor((root + rootNotes[index + 1]) / 2);
    for (const [velLow, velHigh] of velocityLayers) {
      zones.push(new SampleZone({
        id: "root" + root + "-vel" + velLow, buffer, sampleRate,
        rootNote: root, keyLow, keyHigh, velLow, velHigh,
        gainDb: velLow > 64 ? 0 : -4,
        loopStart: options.loopStart ?? null, loopEnd: options.loopEnd ?? null,
        loopMode: options.loopStart !== undefined ? "forward" : "none",
      }));
    }
  });
  return zones;
}
export function pitchShiftBuffer(buffer, semitones, method = "cubic") {
  const ratio = Math.pow(2, semitones / 12);
  const outLength = Math.max(1, Math.round(buffer.length / ratio));
  const out = new Float32Array(outLength);
  for (let i = 0; i < outLength; i++) {
    const pos = i * ratio;
    out[i] = method === "linear" ? interpolateLinear(buffer, pos) : interpolateCubic(buffer, pos);
  }
  return out;
}
export function granularPitchShift(buffer, semitones, sampleRate, options = {}) {
  const grainSize = options.grainSize ?? 2048;
  const hop = options.hop ?? Math.floor(grainSize / 4);
  const ratio = Math.pow(2, semitones / 12);
  const out = new Float32Array(buffer.length);
  const windowSum = new Float32Array(buffer.length);
  const window = new Float32Array(grainSize);
  for (let i = 0; i < grainSize; i++) window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (grainSize - 1));
  for (let outPos = 0; outPos < buffer.length; outPos += hop) {
    const inPos = outPos;
    for (let i = 0; i < grainSize; i++) {
      const target = outPos + i;
      if (target >= buffer.length) break;
      const sourcePos = inPos + i * ratio;
      const sample = interpolateCubic(buffer, sourcePos);
      out[target] += sample * window[i];
      windowSum[target] += window[i];
    }
  }
  for (let i = 0; i < out.length; i++) {
    if (windowSum[i] > 0.001) out[i] /= Math.max(1, windowSum[i] * 0.75);
  }
  void sampleRate;
  return out;
}
export function timeStretchBuffer(buffer, factor, options = {}) {
  if (!(factor > 0)) throw new RangeError("factor must be positive");
  const grainSize = options.grainSize ?? 1024;
  const hopOut = Math.floor(grainSize / 4);
  const hopIn = hopOut / factor;
  const outLength = Math.round(buffer.length * factor);
  const out = new Float32Array(outLength);
  const windowSum = new Float32Array(outLength);
  const window = new Float32Array(grainSize);
  for (let i = 0; i < grainSize; i++) window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (grainSize - 1));
  let inPos = 0;
  for (let outPos = 0; outPos < outLength; outPos += hopOut) {
    for (let i = 0; i < grainSize; i++) {
      const target = outPos + i;
      if (target >= outLength) break;
      const sample = interpolateLinear(buffer, inPos + i);
      out[target] += sample * window[i];
      windowSum[target] += window[i];
    }
    inPos += hopIn;
    if (inPos >= buffer.length) break;
  }
  for (let i = 0; i < outLength; i++) {
    if (windowSum[i] > 0.001) out[i] /= Math.max(1, windowSum[i] * 0.75);
  }
  return out;
}
export function estimatePitch(buffer, sampleRate, options = {}) {
  const minFreq = options.minFreq ?? 50;
  const maxFreq = options.maxFreq ?? 1000;
  const minLag = Math.floor(sampleRate / maxFreq);
  const maxLag = Math.min(Math.floor(sampleRate / minFreq), Math.floor(buffer.length / 2));
  let bestLag = minLag;
  let bestCorrelation = -Infinity;
  let energy = 0;
  for (let i = 0; i < buffer.length; i++) energy += buffer[i] * buffer[i];
  if (energy < 1e-9) return { frequency: 0, confidence: 0, midiNote: 0 };
  const correlations = new Float64Array(maxLag + 2);
  for (let lag = minLag; lag <= maxLag; lag++) {
    let correlation = 0;
    const count = buffer.length - lag;
    for (let i = 0; i < count; i++) correlation += buffer[i] * buffer[i + lag];
    correlation /= count;
    correlations[lag] = correlation;
    if (correlation > bestCorrelation) { bestCorrelation = correlation; bestLag = lag; }
  }
  for (let lag = minLag + 1; lag < maxLag; lag++) {
    const isPeak = correlations[lag] >= correlations[lag - 1] && correlations[lag] >= correlations[lag + 1];
    if (isPeak && correlations[lag] > 0.9 * bestCorrelation) {
      bestLag = lag;
      bestCorrelation = correlations[lag];
      break;
    }
  }
  const frequency = sampleRate / bestLag;
  const confidence = clamp(bestCorrelation / (energy / buffer.length), 0, 1);
  return { frequency, confidence, midiNote: Math.round(69 + 12 * Math.log2(frequency / 440)), lag: bestLag };
}
export function reverseBuffer(buffer) {
  const out = new Float32Array(buffer.length);
  for (let i = 0; i < buffer.length; i++) out[i] = buffer[buffer.length - 1 - i];
  return out;
}
export function trimSilence(buffer, thresholdDb = -48) {
  const threshold = Math.pow(10, thresholdDb / 20);
  let start = 0;
  let end = buffer.length;
  while (start < end && Math.abs(buffer[start]) < threshold) start++;
  while (end > start && Math.abs(buffer[end - 1]) < threshold) end--;
  return { buffer: buffer.slice(start, end), startSample: start, endSample: end };
}
export function normalizeZoneGain(zone, targetPeak = 0.9) {
  let peak = 0;
  for (let i = zone.startSample; i < zone.endSample; i++) peak = Math.max(peak, Math.abs(zone.buffer[i]));
  if (peak === 0) return 0;
  zone.gainDb = 20 * Math.log10(targetPeak / peak);
  return zone.gainDb;
}
export { midiNoteToFrequency, lerp };
