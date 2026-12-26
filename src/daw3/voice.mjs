import { AdsrEnvelope, ModEnvelope, Lfo, ModMatrix } from "./envelope.mjs";
import { createVoiceFilter, updateVoiceFilter } from "./dsp.mjs";
import { sampleAt } from "./resample.mjs";
import { clamp, clamp01, panGains, velocityToGain, SeededRng } from "./util.mjs";
let nextVoiceId = 1;
export class Voice {
  constructor(opts = {}) {
    this.id = nextVoiceId++;
    this.zone = opts.zone;
    this.note = opts.note ?? 60;
    this.velocity = opts.velocity ?? 100;
    this.channel = opts.channel ?? 0;
    this.sampleRate = opts.sampleRate ?? 48000;
    this.zoneGain = opts.zoneGain ?? 1;
    this.startTimeSamples = opts.startTimeSamples ?? 0;
    this.ageSamples = 0;
    this.position = this.zone ? this.zone.startOffset : 0;
    this.direction = this.zone?.reverse ? -1 : 1;
    if (this.zone?.reverse) this.position = this.zone.effectiveEnd() - 1;
    this.baseRate = this.zone ? this.zone.playbackRate(this.note) * (this.zone.sampleRate / this.sampleRate) : 1;
    this.pitchBendSemitones = 0;
    this.interpolation = opts.interpolation ?? "cubic";
    this.ampEnv = opts.ampEnv ? opts.ampEnv.clone() : new AdsrEnvelope();
    this.filterEnv = opts.filterEnv ? opts.filterEnv.clone() : new AdsrEnvelope({ attack: 0.002, decay: 0.3, sustain: 0.4, release: 0.2 });
    this.modEnv = opts.modEnv ? ModEnvelope.fromJSON(opts.modEnv.toJSON()) : new ModEnvelope();
    this.lfo1 = opts.lfo1 ? Lfo.fromJSON(opts.lfo1.toJSON()) : new Lfo({ rateHz: 5, depth: 0 });
    this.lfo2 = opts.lfo2 ? Lfo.fromJSON(opts.lfo2.toJSON()) : new Lfo({ rateHz: 0.7, waveform: "triangle", depth: 0 });
    this.modMatrix = opts.modMatrix ? ModMatrix.fromJSON(opts.modMatrix.toJSON()) : new ModMatrix();
    this.filterKind = opts.filterKind ?? "lowpass";
    this.baseCutoff = opts.cutoff ?? 16000;
    this.resonance = opts.resonance ?? 0.15;
    this.filterEnvAmount = opts.filterEnvAmount ?? 0;
    this.keyTrackCutoff = opts.keyTrackCutoff ?? 0;
    this.filters = [createVoiceFilter(this.filterKind, this.sampleRate, this.baseCutoff, this.resonance),
      createVoiceFilter(this.filterKind, this.sampleRate, this.baseCutoff, this.resonance)];
    this.gain = opts.gain ?? 1;
    this.pan = clamp((opts.pan ?? 0) + (this.zone?.pan ?? 0), -1, 1);
    this.released = false;
    this.sustained = false;
    this.finished = false;
    this.stolen = false;
    this.stealFadeSamples = 0;
    this.stealFadeTotal = 0;
    this.loopCount = 0;
    this.inReleaseLoop = false;
    this.randomValue = new SeededRng(this.id * 7919 + this.note).next() * 2 - 1;
    this.modWheel = 0;
    this.aftertouch = 0;
    this.lastLevel = 0;
    this.oneShot = this.zone?.oneShot ?? false;
    this.ampEnv.trigger(velocityToGain(this.velocity), this.note);
    this.filterEnv.trigger(velocityToGain(this.velocity), this.note);
    this.modEnv.trigger();
    this.lfo1.trigger();
    this.lfo2.trigger();
  }
  get isActive() {
    return !this.finished;
  }
  release() {
    if (this.oneShot) return;
    if (this.released) return;
    this.released = true;
    this.ampEnv.releaseNote();
    this.filterEnv.releaseNote();
    this.modEnv.releaseNote();
    if (this.zone?.loopMode === "release") this.inReleaseLoop = true;
  }
  steal(fadeSamples = 128) {
    this.stolen = true;
    this.stealFadeTotal = Math.max(1, fadeSamples);
    this.stealFadeSamples = this.stealFadeTotal;
  }
  forceStop() {
    this.finished = true;
  }
  currentRate(modPitchSemitones = 0) {
    const bendRatio = Math.pow(2, (this.pitchBendSemitones + modPitchSemitones) / 12);
    return this.baseRate * bendRatio;
  }
  readChannel(channelIndex, position, rate) {
    const channels = this.zone.channels;
    const buffer = channels[Math.min(channelIndex, channels.length - 1)];
    let value = sampleAt(buffer, position, this.interpolation, Math.abs(rate));
    const fade = this.zone.loopCrossfade;
    if (fade > 0 && this.zone.loopMode !== "off") {
      const loopStart = this.zone.loopStart;
      const loopEnd = this.zone.effectiveLoopEnd();
      const distToEnd = loopEnd - position;
      if (this.direction > 0 && distToEnd < fade && distToEnd > 0) {
        const headPos = loopStart + (fade - distToEnd);
        const headValue = sampleAt(buffer, headPos, this.interpolation, Math.abs(rate));
        const t = 1 - distToEnd / fade;
        const gainOut = Math.cos((t * Math.PI) / 2);
        const gainIn = Math.sin((t * Math.PI) / 2);
        value = value * gainOut + headValue * gainIn;
      }
    }
    return value;
  }
  advancePosition(rate) {
    const zone = this.zone;
    const loopStart = zone.loopStart;
    const loopEnd = zone.effectiveLoopEnd();
    const end = zone.effectiveEnd();
    this.position += rate * this.direction;
    if (zone.loopMode === "forward" && this.direction > 0) {
      if (this.position >= loopEnd) {
        const loopLength = Math.max(1, loopEnd - loopStart);
        const overshoot = this.position - loopEnd;
        this.position = loopStart + (overshoot % loopLength);
        this.loopCount++;
      }
    } else if (zone.loopMode === "pingpong") {
      if (this.direction > 0 && this.position >= loopEnd) {
        this.position = loopEnd - (this.position - loopEnd);
        this.direction = -1;
        this.loopCount++;
      } else if (this.direction < 0 && this.position <= loopStart) {
        this.position = loopStart + (loopStart - this.position);
        this.direction = 1;
        this.loopCount++;
      }
    } else if (zone.loopMode === "release") {
      if (!this.inReleaseLoop && this.position >= loopEnd) {
        const loopLength = Math.max(1, loopEnd - loopStart);
        this.position = loopStart + ((this.position - loopEnd) % loopLength);
        this.loopCount++;
      } else if (this.inReleaseLoop && this.position >= end) {
        this.finished = true;
      }
    } else if (zone.loopMode === "reverse" || zone.reverse) {
      if (this.position <= zone.startOffset) {
        if (zone.loopMode === "reverse") {
          this.position = end - 1;
          this.loopCount++;
        } else this.finished = true;
      }
    } else {
      if (this.direction > 0 && this.position >= end) this.finished = true;
      if (this.direction < 0 && this.position < 0) this.finished = true;
    }
  }
  renderBlock(frames, outLeft, outRight, offset = 0) {
    if (this.finished || !this.zone) return 0;
    const velGain = Math.pow(velocityToGain(this.velocity), this.zone.amplitudeVelocityTrack);
    const pan = panGains(this.pan);
    let rendered = 0;
    for (let i = 0; i < frames; i++) {
      if (this.finished) break;
      const ampValue = this.ampEnv.next(this.sampleRate);
      const filterEnvValue = this.filterEnv.next(this.sampleRate);
      const modEnvValue = this.modEnv.next(this.sampleRate);
      const lfo1Value = this.lfo1.next(this.sampleRate);
      const lfo2Value = this.lfo2.next(this.sampleRate);
      const mods = this.modMatrix.evaluate({
        lfo1: lfo1Value,
        lfo2: lfo2Value,
        modEnv: modEnvValue,
        ampEnv: ampValue,
        velocity: velocityToGain(this.velocity),
        keyTrack: (this.note - 60) / 60,
        modWheel: this.modWheel,
        aftertouch: this.aftertouch,
        pitchBend: this.pitchBendSemitones / 2,
        random: this.randomValue,
      });
      const rate = this.currentRate(mods.pitch * 12);
      const rawLeft = this.readChannel(0, this.position, rate);
      const rawRight = this.zone.channelCount > 1 ? this.readChannel(1, this.position, rate) : rawLeft;
      const keyCutoffFactor = Math.pow(2, (this.keyTrackCutoff * (this.note - 60)) / 12);
      const envCutoffFactor = Math.pow(2, this.filterEnvAmount * filterEnvValue * 4);
      const modCutoffFactor = Math.pow(2, mods.cutoff * 4);
      const zoneCutoffFactor = Math.pow(2, (this.zone.filterCutoffOffset ?? 0) / 12);
      const cutoff = clamp(this.baseCutoff * keyCutoffFactor * envCutoffFactor * modCutoffFactor * zoneCutoffFactor, 30, this.sampleRate * 0.48);
      if (i % 16 === 0) {
        const res = clamp01(this.resonance + mods.resonance * 0.5);
        updateVoiceFilter(this.filters[0], this.filterKind, cutoff, res);
        updateVoiceFilter(this.filters[1], this.filterKind, cutoff, res);
      }
      let filteredLeft = this.filters[0].process(rawLeft);
      let filteredRight = this.filters[1].process(rawRight);
      let stealGain = 1;
      if (this.stolen) {
        stealGain = this.stealFadeSamples / this.stealFadeTotal;
        this.stealFadeSamples--;
        if (this.stealFadeSamples <= 0) this.finished = true;
      }
      const ampMod = clamp(1 + mods.amp, 0, 2);
      const level = ampValue * velGain * this.zoneGain * this.zone.gainLinear() * this.gain * stealGain * ampMod;
      const panMod = clamp(this.pan + mods.pan, -1, 1);
      const pg = Math.abs(mods.pan) > 0.001 ? panGains(panMod) : pan;
      const monoCompensation = this.zone.channelCount > 1 ? 1 : 1.4142;
      outLeft[offset + i] += filteredLeft * level * pg.left * monoCompensation;
      outRight[offset + i] += filteredRight * level * pg.right * monoCompensation;
      this.lastLevel = Math.abs(level);
      this.advancePosition(rate);
      this.ageSamples++;
      rendered++;
      if (!this.ampEnv.isActive() && this.released) this.finished = true;
      if (this.oneShot && this.finished) break;
    }
    return rendered;
  }
  priorityScore() {
    let score = this.lastLevel * 10;
    if (this.released) score -= 5;
    if (this.sustained) score -= 2;
    score -= Math.min(2, this.ageSamples / (this.sampleRate * 10));
    score += velocityToGain(this.velocity);
    return score;
  }
  describe() {
    return {
      id: this.id,
      note: this.note,
      velocity: this.velocity,
      zone: this.zone?.name,
      position: Math.round(this.position),
      released: this.released,
      finished: this.finished,
      loopCount: this.loopCount,
      ageSeconds: this.ageSamples / this.sampleRate,
      level: this.lastLevel,
    };
  }
}
export class VoiceAllocator {
  constructor(maxVoices = 32, stealMode = "quietest") {
    this.maxVoices = maxVoices;
    this.stealMode = stealMode;
    this.voices = [];
  }
  activeVoices() {
    return this.voices.filter((v) => v.isActive);
  }
  prune() {
    this.voices = this.voices.filter((v) => v.isActive);
  }
  allocate(voice) {
    this.prune();
    const active = this.activeVoices();
    if (active.length >= this.maxVoices) {
      const victim = this.chooseVictim(active, voice);
      if (victim) victim.steal(96);
    }
    this.voices.push(voice);
    return voice;
  }
  chooseVictim(active, incoming) {
    if (!active.length) return null;
    if (this.stealMode === "oldest") {
      return active.slice().sort((a, b) => b.ageSamples - a.ageSamples)[0];
    }
    if (this.stealMode === "sameNoteFirst") {
      const same = active.filter((v) => v.note === incoming.note && v.channel === incoming.channel);
      const pool = same.length ? same : active;
      return pool.slice().sort((a, b) => a.priorityScore() - b.priorityScore())[0];
    }
    if (this.stealMode === "releasedFirst") {
      const released = active.filter((v) => v.released);
      const pool = released.length ? released : active;
      return pool.slice().sort((a, b) => a.priorityScore() - b.priorityScore())[0];
    }
    return active.slice().sort((a, b) => a.priorityScore() - b.priorityScore())[0];
  }
  voicesForNote(note, channel = 0) {
    return this.activeVoices().filter((v) => v.note === note && v.channel === channel);
  }
  releaseNote(note, channel = 0) {
    let count = 0;
    for (const v of this.voicesForNote(note, channel)) {
      v.release();
      count++;
    }
    return count;
  }
  allNotesOff() {
    for (const v of this.activeVoices()) v.release();
  }
  allSoundOff() {
    for (const v of this.voices) v.forceStop();
    this.voices.length = 0;
  }
  setPitchBend(semitones, channel = null) {
    for (const v of this.activeVoices()) {
      if (channel === null || v.channel === channel) v.pitchBendSemitones = semitones;
    }
  }
  setModWheel(value, channel = null) {
    for (const v of this.activeVoices()) {
      if (channel === null || v.channel === channel) v.modWheel = clamp01(value);
    }
  }
  setAftertouch(value, note = null, channel = null) {
    for (const v of this.activeVoices()) {
      if ((note === null || v.note === note) && (channel === null || v.channel === channel)) {
        v.aftertouch = clamp01(value);
      }
    }
  }
}
