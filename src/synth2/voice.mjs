import { clamp, clamp01, midiToFreq, velocityToGain, equalPowerPan, wrapPhase } from "./core.mjs";
import { Wavetable, WavetableOscillator, NoiseGenerator, HARMONIC_RECIPES, tableFromHarmonics, morphTables } from "./wavetable.mjs";
import { AdsrEnvelope } from "./envelope.mjs";
import { BiquadFilter, LadderFilter, resonanceToQ, cutoffWithKeyTracking } from "./filter.mjs";
import { Lfo } from "./lfo.mjs";
const wavetableCache = new Map();
export function wavetableForRecipe(recipe) {
  if (wavetableCache.has(recipe)) return wavetableCache.get(recipe);
  if (!HARMONIC_RECIPES[recipe]) throw new RangeError("unknown recipe " + recipe);
  const base = tableFromHarmonics(HARMONIC_RECIPES[recipe]);
  const bright = tableFromHarmonics(HARMONIC_RECIPES.sawBright);
  const soft = tableFromHarmonics(HARMONIC_RECIPES.sine);
  const frames = [];
  for (let i = 0; i < 9; i++) {
    const t = i / 8;
    if (t < 0.5) frames.push(morphTables(soft, base, t * 2));
    else frames.push(morphTables(base, bright, (t - 0.5) * 2));
  }
  const table = new Wavetable(frames);
  wavetableCache.set(recipe, table);
  return table;
}
export function clearWavetableCache() { wavetableCache.clear(); }
export class Voice {
  constructor(sampleRate = 44100, patch, id = 0) {
    this.sampleRate = sampleRate;
    this.id = id;
    this.patch = patch;
    this.note = -1;
    this.velocity = 0;
    this.channel = 0;
    this.active = false;
    this.ageSamples = 0;
    this.startedAt = 0;
    this.currentFreq = 440;
    this.targetFreq = 440;
    this.glideCoeff = 1;
    this.pitchBendSemitones = 0;
    this.modWheel = 0;
    this.aftertouch = 0;
    this.sustainPedalHeld = false;
    this.pendingNoteOff = false;
    this.osc1 = new WavetableOscillator(wavetableForRecipe(patch.osc1.recipe), sampleRate);
    this.osc2 = new WavetableOscillator(wavetableForRecipe(patch.osc2.recipe), sampleRate);
    this.subOsc = new WavetableOscillator(wavetableForRecipe("subSineHarmonic"), sampleRate);
    this.unisonOscs = [];
    this.noise = new NoiseGenerator(1000 + id * 7919, sampleRate);
    this.ampEnv = new AdsrEnvelope(sampleRate, patch.ampEnv);
    this.filterEnv = new AdsrEnvelope(sampleRate, patch.filterEnv);
    this.lfo = new Lfo(sampleRate, patch.lfo);
    this.filter = new BiquadFilter(sampleRate, patch.filter.type ?? "lowpass", patch.filter.cutoff, resonanceToQ(patch.filter.resonance));
    this.ladder = new LadderFilter(sampleRate, patch.filter.cutoff, patch.filter.resonance, patch.filter.drive ?? 1);
    this.lastLevel = 0;
    this.pan = patch.master?.pan ?? 0;
    this.setupUnison();
  }
  setupUnison() {
    const count = clamp(Math.round(this.patch.unison?.voices ?? 1), 1, 9);
    this.unisonOscs = [];
    for (let i = 1; i < count; i++) {
      const osc = new WavetableOscillator(wavetableForRecipe(this.patch.osc1.recipe), this.sampleRate);
      const position = count === 1 ? 0 : (i / (count - 1)) * 2 - 1;
      osc.detuneCents = position * (this.patch.unison.detuneCents ?? 12);
      osc.reset((i * 0.37) % 1);
      this.unisonOscs.push(osc);
    }
  }
  setPatch(patch) {
    this.patch = patch;
    this.osc1.wavetable = wavetableForRecipe(patch.osc1.recipe);
    this.osc2.wavetable = wavetableForRecipe(patch.osc2.recipe);
    this.ampEnv.setParams(patch.ampEnv);
    this.filterEnv.setParams(patch.filterEnv);
    this.lfo.rateHz = patch.lfo.rateHz;
    this.lfo.shape = patch.lfo.shape;
    this.setupUnison();
  }
  noteFrequency(note, oscPatch) {
    const semis = note + (oscPatch.octave ?? 0) * 12 + (oscPatch.semitone ?? 0);
    return midiToFreq(semis) * Math.pow(2, (oscPatch.detuneCents ?? 0) / 1200);
  }
  noteOn(note, velocity = 100, channel = 0, glideFromFreq = null) {
    this.note = note;
    this.velocity = velocity;
    this.channel = channel;
    this.active = true;
    this.ageSamples = 0;
    this.pendingNoteOff = false;
    this.sustainPedalHeld = false;
    this.targetFreq = midiToFreq(note);
    if (glideFromFreq && this.patch.glide > 0) {
      this.currentFreq = glideFromFreq;
      this.glideCoeff = 1 - Math.exp(-1 / (this.sampleRate * this.patch.glide));
    } else {
      this.currentFreq = this.targetFreq;
      this.glideCoeff = 1;
      this.osc1.reset(0);
      this.osc2.reset(0.001);
      this.subOsc.reset(0);
      for (let i = 0; i < this.unisonOscs.length; i++) this.unisonOscs[i].reset((i + 1) * 0.23 % 1);
    }
    this.osc1.morph = this.patch.osc1.morph;
    this.osc2.morph = this.patch.osc2.morph;
    this.ampEnv.noteOn(velocity / 127, glideFromFreq === null);
    this.filterEnv.noteOn(velocity / 127, glideFromFreq === null);
    this.lfo.noteOn();
    this.filter.reset();
    this.ladder.reset();
  }
  noteOff() {
    if (this.sustainPedalHeld) {
      this.pendingNoteOff = true;
      return;
    }
    this.ampEnv.noteOff();
    this.filterEnv.noteOff();
  }
  releaseSustainPedal() {
    this.sustainPedalHeld = false;
    if (this.pendingNoteOff) {
      this.pendingNoteOff = false;
      this.ampEnv.noteOff();
      this.filterEnv.noteOff();
    }
  }
  kill(fastRelease = true) {
    if (fastRelease) {
      this.ampEnv.release = Math.min(this.ampEnv.release, 0.01);
      this.ampEnv.noteOff();
      this.filterEnv.noteOff();
    } else {
      this.ampEnv.forceIdle();
      this.filterEnv.forceIdle();
      this.active = false;
      this.note = -1;
    }
  }
  isActive() {
    return this.active && this.ampEnv.isActive();
  }
  isReleasing() { return this.ampEnv.isReleasing(); }
  updateFrequencies(lfoValue) {
    this.currentFreq += this.glideCoeff * (this.targetFreq - this.currentFreq);
    const bendRatio = Math.pow(2, this.pitchBendSemitones / 12);
    const vibratoRatio = Math.pow(2, lfoValue * (this.patch.lfo.pitchAmount ?? 0) * (1 + this.modWheel));
    const base = this.currentFreq * bendRatio * vibratoRatio;
    const ratio1 = Math.pow(2, ((this.patch.osc1.octave ?? 0) * 12 + (this.patch.osc1.semitone ?? 0)) / 12);
    const ratio2 = Math.pow(2, ((this.patch.osc2.octave ?? 0) * 12 + (this.patch.osc2.semitone ?? 0)) / 12);
    this.osc1.setFrequency(base * ratio1);
    this.osc1.detuneCents = this.patch.osc1.detuneCents ?? 0;
    this.osc2.setFrequency(base * ratio2);
    this.osc2.detuneCents = this.patch.osc2.detuneCents ?? 0;
    this.subOsc.setFrequency(base * Math.pow(2, (this.patch.sub.octave ?? -1)));
    for (const osc of this.unisonOscs) osc.setFrequency(base * ratio1);
  }
  process() {
    if (!this.isActive()) {
      this.active = false;
      this.lastLevel = 0;
      return { left: 0, right: 0 };
    }
    this.ageSamples++;
    const lfoValue = this.lfo.process();
    this.updateFrequencies(lfoValue);
    const morphMod = lfoValue * (this.patch.lfo.morphAmount ?? 0);
    let sample = this.osc1.process(0, morphMod) * (this.patch.osc1.level ?? 0.8);
    const unisonCount = this.unisonOscs.length + 1;
    if (this.unisonOscs.length) {
      let uni = sample;
      for (const osc of this.unisonOscs) {
        osc.morph = this.patch.osc1.morph;
        uni += osc.process(0, morphMod) * (this.patch.osc1.level ?? 0.8);
      }
      sample = uni / Math.sqrt(unisonCount);
    }
    sample += this.osc2.process(0, morphMod * 0.5) * (this.patch.osc2.level ?? 0);
    sample += this.subOsc.process() * (this.patch.sub.level ?? 0);
    if ((this.patch.noise.level ?? 0) > 0) {
      sample += this.noise.process(this.patch.noise.kind ?? "white") * this.patch.noise.level;
    }
    const filterEnvLevel = this.filterEnv.process();
    const tracked = cutoffWithKeyTracking(this.patch.filter.cutoff, this.note, this.patch.filter.keyTracking ?? 0.3);
    const envOctaves = (this.patch.filter.envAmount ?? 0) * 4;
    const lfoOctaves = lfoValue * (this.patch.lfo.cutoffAmount ?? 0) * 2;
    const cutoff = clamp(tracked * Math.pow(2, filterEnvLevel * envOctaves + lfoOctaves + this.aftertouch * 0.5), 20, this.sampleRate * 0.48);
    let filtered;
    if (this.patch.filter.mode === "ladder") {
      this.ladder.setParams({ frequency: cutoff, resonance: this.patch.filter.resonance, drive: this.patch.filter.drive ?? 1 });
      filtered = this.ladder.process(sample);
    } else {
      this.filter.setParams({ type: this.patch.filter.type ?? "lowpass", frequency: cutoff, q: resonanceToQ(this.patch.filter.resonance) });
      filtered = this.filter.process(sample);
    }
    const ampLevel = this.ampEnv.process();
    const tremolo = 1 - (this.patch.lfo.ampAmount ?? 0) * (0.5 - 0.5 * lfoValue);
    const gain = ampLevel * velocityToGain(this.velocity) * tremolo * (this.patch.master?.gain ?? 0.8);
    const mono = filtered * gain;
    this.lastLevel = Math.abs(mono);
    const pan = equalPowerPan(clamp(this.pan + (this.unisonOscs.length ? 0 : 0), -1, 1));
    return { left: mono * pan.left * Math.SQRT2, right: mono * pan.right * Math.SQRT2 };
  }
}
