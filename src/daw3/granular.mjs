import { clamp, clamp01, panGains, SeededRng, windowByName } from "./util.mjs";
import { sampleAt } from "./resample.mjs";
export class Grain {
  constructor(opts) {
    this.sourcePosition = opts.sourcePosition;
    this.rate = opts.rate ?? 1;
    this.durationSamples = opts.durationSamples;
    this.age = 0;
    this.pan = opts.pan ?? 0;
    this.gain = opts.gain ?? 1;
    this.reverse = opts.reverse ?? false;
    this.window = opts.window;
    this.finished = false;
  }
  render(buffer, outLeft, outRight, offset, frames, interpolation = "cubic") {
    const pan = panGains(this.pan);
    let rendered = 0;
    for (let i = 0; i < frames; i++) {
      if (this.age >= this.durationSamples) {
        this.finished = true;
        break;
      }
      const progress = this.age / this.durationSamples;
      const windowIndex = Math.min(this.window.length - 1, Math.floor(progress * this.window.length));
      const windowGain = this.window[windowIndex];
      const direction = this.reverse ? -1 : 1;
      const pos = this.sourcePosition + direction * this.age * this.rate;
      const sample = sampleAt(buffer, pos, interpolation, this.rate);
      const level = sample * windowGain * this.gain;
      outLeft[offset + i] += level * pan.left * 1.4142;
      outRight[offset + i] += level * pan.right * 1.4142;
      this.age++;
      rendered++;
    }
    if (this.age >= this.durationSamples) this.finished = true;
    return rendered;
  }
}
export class GranularEngine {
  constructor(opts = {}) {
    this.buffer = opts.buffer ?? new Float32Array(0);
    this.sampleRate = opts.sampleRate ?? 48000;
    this.position = opts.position ?? 0.5;
    this.positionSpray = opts.positionSpray ?? 0.05;
    this.grainSizeMs = opts.grainSizeMs ?? 90;
    this.grainSizeSpray = opts.grainSizeSpray ?? 0.3;
    this.density = opts.density ?? 24;
    this.pitchSemitones = opts.pitchSemitones ?? 0;
    this.pitchSprayCents = opts.pitchSprayCents ?? 0;
    this.panSpray = opts.panSpray ?? 0.6;
    this.reverseProbability = opts.reverseProbability ?? 0;
    this.windowName = opts.windowName ?? "hann";
    this.scanRate = opts.scanRate ?? 0;
    this.gain = opts.gain ?? 0.8;
    this.maxGrains = opts.maxGrains ?? 128;
    this.rng = new SeededRng(opts.seed ?? 424242);
    this.grains = [];
    this.samplesUntilNextGrain = 0;
    this.totalGrainsSpawned = 0;
    this.windowCache = new Map();
  }
  setBuffer(buffer, sampleRate = this.sampleRate) {
    this.buffer = buffer;
    this.sampleRate = sampleRate;
    this.grains.length = 0;
  }
  windowFor(size) {
    const key = `${this.windowName}:${size}`;
    if (!this.windowCache.has(key)) {
      if (this.windowCache.size > 32) this.windowCache.clear();
      this.windowCache.set(key, windowByName(this.windowName, size));
    }
    return this.windowCache.get(key);
  }
  spawnGrain(noteOffsetSemitones = 0) {
    if (!this.buffer.length) return null;
    if (this.grains.length >= this.maxGrains) this.grains.shift();
    const spray = (this.rng.next() * 2 - 1) * this.positionSpray;
    const normalizedPos = clamp01(this.position + spray);
    const sourcePosition = normalizedPos * Math.max(0, this.buffer.length - 1);
    const sizeFactor = 1 + (this.rng.next() * 2 - 1) * this.grainSizeSpray;
    const durationSamples = Math.max(64, Math.round((this.grainSizeMs / 1000) * this.sampleRate * sizeFactor));
    const pitchSpray = (this.rng.next() * 2 - 1) * this.pitchSprayCents;
    const semitones = this.pitchSemitones + noteOffsetSemitones + pitchSpray / 100;
    const rate = Math.pow(2, semitones / 12);
    const grain = new Grain({
      sourcePosition,
      rate,
      durationSamples,
      pan: (this.rng.next() * 2 - 1) * this.panSpray,
      gain: this.gain * (0.7 + this.rng.next() * 0.3),
      reverse: this.rng.next() < this.reverseProbability,
      window: this.windowFor(durationSamples),
    });
    this.grains.push(grain);
    this.totalGrainsSpawned++;
    return grain;
  }
  renderBlock(frames, outLeft, outRight, offset = 0, noteOffsetSemitones = 0, active = true) {
    const interval = Math.max(1, Math.round(this.sampleRate / Math.max(0.1, this.density)));
    for (let i = 0; i < frames; i++) {
      if (active && this.buffer.length) {
        if (this.samplesUntilNextGrain <= 0) {
          this.spawnGrain(noteOffsetSemitones);
          const jitter = 0.75 + this.rng.next() * 0.5;
          this.samplesUntilNextGrain = Math.round(interval * jitter);
        }
        this.samplesUntilNextGrain--;
        if (this.scanRate !== 0) {
          this.position = clamp01(this.position + this.scanRate / this.sampleRate);
          if (this.position >= 1) this.position = 0;
          if (this.position < 0) this.position = 1;
        }
      }
      const singleL = new Float32Array(1);
      const singleR = new Float32Array(1);
      for (const grain of this.grains) grain.render(this.buffer, singleL, singleR, 0, 1);
      outLeft[offset + i] += singleL[0];
      outRight[offset + i] += singleR[0];
      this.grains = this.grains.filter((g) => !g.finished);
    }
  }
  render(seconds, noteOffsetSemitones = 0) {
    const frames = Math.round(seconds * this.sampleRate);
    const left = new Float32Array(frames);
    const right = new Float32Array(frames);
    const block = 512;
    for (let pos = 0; pos < frames; pos += block) {
      this.renderBlock(Math.min(block, frames - pos), left, right, pos, noteOffsetSemitones, true);
    }
    return { left, right, sampleRate: this.sampleRate, grainsSpawned: this.totalGrainsSpawned };
  }
  freeze(position = this.position) {
    this.position = clamp01(position);
    this.scanRate = 0;
    this.positionSpray = Math.min(this.positionSpray, 0.01);
    return this;
  }
  applyPreset(name) {
    const presets = {
      cloud: { grainSizeMs: 180, density: 36, positionSpray: 0.12, pitchSprayCents: 18, panSpray: 0.9, windowName: "hann" },
      shimmer: { grainSizeMs: 120, density: 28, pitchSemitones: 12, pitchSprayCents: 35, panSpray: 1, reverseProbability: 0.15 },
      stutter: { grainSizeMs: 35, density: 48, positionSpray: 0.005, grainSizeSpray: 0.05, panSpray: 0.2, windowName: "tukey" },
      drone: { grainSizeMs: 400, density: 10, positionSpray: 0.03, pitchSprayCents: 6, panSpray: 0.7, windowName: "blackman" },
      glitch: { grainSizeMs: 55, density: 60, positionSpray: 0.35, pitchSprayCents: 300, reverseProbability: 0.35, panSpray: 1 },
      choir: { grainSizeMs: 220, density: 22, pitchSprayCents: 12, panSpray: 0.85, windowName: "hann" },
    };
    if (!presets[name]) throw new Error(`unknown granular preset: ${name}`);
    Object.assign(this, presets[name]);
    return this;
  }
  toJSON() {
    return {
      position: this.position,
      positionSpray: this.positionSpray,
      grainSizeMs: this.grainSizeMs,
      grainSizeSpray: this.grainSizeSpray,
      density: this.density,
      pitchSemitones: this.pitchSemitones,
      pitchSprayCents: this.pitchSprayCents,
      panSpray: this.panSpray,
      reverseProbability: this.reverseProbability,
      windowName: this.windowName,
      scanRate: this.scanRate,
      gain: this.gain,
      maxGrains: this.maxGrains,
    };
  }
  static fromJSON(data, buffer, sampleRate) {
    return new GranularEngine({ ...data, buffer, sampleRate });
  }
}
export function granularize(buffer, sampleRate, seconds, opts = {}) {
  const engine = new GranularEngine({ ...opts, buffer, sampleRate });
  if (opts.preset) engine.applyPreset(opts.preset);
  return engine.render(seconds, opts.noteOffsetSemitones ?? 0);
}
export class GranularVoice {
  constructor(opts = {}) {
    this.engine = new GranularEngine(opts);
    this.note = opts.note ?? 60;
    this.rootNote = opts.rootNote ?? 60;
    this.velocity = opts.velocity ?? 100;
    this.finished = false;
    this.released = false;
    this.releaseGain = 1;
    this.releaseSamplesLeft = 0;
    this.ageSamples = 0;
  }
  release(releaseSeconds = 0.4) {
    this.released = true;
    this.releaseSamplesLeft = Math.round(releaseSeconds * this.engine.sampleRate);
    this.releaseTotal = Math.max(1, this.releaseSamplesLeft);
  }
  renderBlock(frames, outLeft, outRight, offset = 0) {
    const tempL = new Float32Array(frames);
    const tempR = new Float32Array(frames);
    this.engine.renderBlock(frames, tempL, tempR, 0, this.note - this.rootNote, !this.released);
    const velGain = Math.pow(clamp01(this.velocity / 127), 1.4);
    for (let i = 0; i < frames; i++) {
      let gain = velGain;
      if (this.released) {
        gain *= this.releaseSamplesLeft / this.releaseTotal;
        this.releaseSamplesLeft--;
        if (this.releaseSamplesLeft <= 0) this.finished = true;
      }
      outLeft[offset + i] += tempL[i] * gain;
      outRight[offset + i] += tempR[i] * gain;
      this.ageSamples++;
    }
  }
  get isActive() {
    return !this.finished;
  }
  priorityScore() {
    return this.released ? -4 : 1;
  }
}
