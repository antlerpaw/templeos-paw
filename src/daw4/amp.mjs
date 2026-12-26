import { assertSampleRate, clamp, clamp01, dbToGain, ensureOutput, deepClone } from './util.mjs';
import { NoiseGate, Compressor, Limiter } from './dynamics.mjs';
import { Waveshaper, Preamp } from './waveshaper.mjs';
import { ToneStack, GraphicEq } from './tonestack.mjs';
import { PowerAmp } from './poweramp.mjs';
import { Cabinet } from './cabinet.mjs';
import { Chorus, Flanger, Phaser, Tremolo } from './modulation.mjs';
import { DelayPedal } from './delay.mjs';
import { Reverb, SpringReverb } from './reverb.mjs';
import { Wah, AutoWah } from './wah.mjs';
import { defaultAmpParams, findPreset, normalizePreset, morphPresets } from './presets.mjs';
import { MidiCcMapper, ProgramChangeBank } from './midi.mjs';
import { AMP_PRESETS } from './presets.mjs';
import { UndoHistory, diffStates } from './undo.mjs';
import { encodeWav, renderOffline } from './wav.mjs';
import { analyzeBuffer, totalHarmonicDistortion, peakFrequency } from './fft.mjs';
export const AMP_CHAIN_ORDER = Object.freeze([
  'input', 'gate', 'compressor', 'wah', 'distortion', 'preamp',
  'tone', 'eq', 'power', 'cabinet', 'chorus', 'flanger',
  'phaser', 'tremolo', 'delay', 'reverb', 'limiter', 'output',
]);
export class GuitarAmp {
  constructor(sampleRate = 48000, options = {}) {
    this.sampleRate = assertSampleRate(sampleRate);
    this.params = normalizePreset(options.preset ?? defaultAmpParams());
    this.buildChain();
    this.applyParams(this.params, { skipCabinetRegen: true });
    this.history = new UndoHistory({ initial: this.params, initialLabel: this.params.name, limit: options.undoLimit ?? 100 });
    this.midi = new MidiCcMapper();
    this.programBank = new ProgramChangeBank(AMP_PRESETS.map((p) => p.name));
    this.bypassed = false;
    this.inputLevel = 0;
    this.outputLevel = 0;
    this.samplesProcessed = 0;
  }
  buildChain() {
    const sr = this.sampleRate;
    const p = this.params;
    this.gate = new NoiseGate(sr, p.gate);
    this.compressor = new Compressor(sr, p.compressor);
    this.wah = new Wah(sr, p.wah);
    this.autoWah = new AutoWah(sr, p.wah);
    this.distortion = new Waveshaper(sr, p.distortion);
    this.preamp = new Preamp(sr, p.preamp);
    this.tone = new ToneStack(sr, p.tone);
    this.eq = new GraphicEq(sr);
    this.eq.setAllDb(p.eq.gainsDb);
    this.power = new PowerAmp(sr, p.power);
    this.cabinet = new Cabinet(sr, p.cabinet);
    this.chorus = new Chorus(sr, p.chorus);
    this.flanger = new Flanger(sr, p.flanger);
    this.phaser = new Phaser(sr, p.phaser);
    this.tremolo = new Tremolo(sr, p.tremolo);
    this.delay = new DelayPedal(sr, p.delay);
    this.reverb = new Reverb(sr, p.reverb);
    this.springReverb = new SpringReverb(sr, { mix: p.reverb.mix });
    this.limiter = new Limiter(sr, { ceilingDb: -0.3, releaseMs: 70 });
    return this;
  }
  applyParams(params, options = {}) {
    const p = normalizePreset(params);
    this.params = p;
    this.gate.setParams(p.gate);
    this.compressor.setParams(p.compressor);
    this.wah.setParams(p.wah);
    this.autoWah.setParams(p.wah);
    this.distortion.setParams(p.distortion);
    if (this.preamp.stages.length !== p.preamp.stages) {
      this.preamp = new Preamp(this.sampleRate, p.preamp);
    } else {
      this.preamp.setParams(p.preamp);
    }
    this.tone.setParams(p.tone);
    this.eq.setAllDb(p.eq.gainsDb);
    this.power.setParams(p.power);
    if (!options.skipCabinetRegen) {
      if (this.cabinet.model !== p.cabinet.model) this.cabinet.setModel(p.cabinet.model);
      if (this.cabinet.micPosition !== p.cabinet.micPosition) this.cabinet.setMicPosition(p.cabinet.micPosition);
    }
    this.cabinet.setMix(p.cabinet.mix);
    this.cabinet.enabled = p.cabinet.enabled;
    this.chorus.setParams(p.chorus);
    this.flanger.setParams(p.flanger);
    this.phaser.setParams(p.phaser);
    this.tremolo.setParams(p.tremolo);
    this.delay.setParams(p.delay);
    this.reverb.setParams(p.reverb);
    this.springReverb.setMix(p.reverb.mix);
    this.springReverb.enabled = p.reverb.enabled && p.reverb.type === 'spring';
    return this;
  }
  getParams() {
    return deepClone(this.params);
  }
  setParam(path, value, options = {}) {
    const parts = path.split('.');
    const next = deepClone(this.params);
    let target = next;
    for (let i = 0; i < parts.length - 1; i++) {
      if (target[parts[i]] === undefined) target[parts[i]] = {};
      target = target[parts[i]];
    }
    target[parts[parts.length - 1]] = value;
    this.applyParams(next);
    if (options.recordUndo !== false) {
      this.history.push(this.params, options.label ?? `set ${path}`, {
        coalesceKey: options.coalesce === false ? null : path,
      });
    }
    return this;
  }
  getParam(path) {
    const parts = path.split('.');
    let value = this.params;
    for (const part of parts) value = value?.[part];
    return value;
  }
  loadPreset(nameOrParams, options = {}) {
    let presetParams;
    if (typeof nameOrParams === 'string') {
      presetParams = findPreset(nameOrParams);
      if (!presetParams) throw new RangeError(`unknown amp preset: ${nameOrParams}`);
    } else {
      presetParams = normalizePreset(nameOrParams);
    }
    this.applyParams(presetParams);
    if (options.resetState !== false) this.reset();
    if (options.recordUndo !== false) {
      this.history.push(this.params, `preset ${this.params.name}`);
    }
    return deepClone(this.params);
  }
  morphTo(nameOrParams, amount) {
    const target = typeof nameOrParams === 'string' ? findPreset(nameOrParams) : nameOrParams;
    if (!target) throw new RangeError(`unknown amp preset: ${nameOrParams}`);
    const morphed = morphPresets(this.params, target, amount);
    this.applyParams(morphed);
    this.history.push(this.params, `morph ${Math.round(clamp01(amount) * 100)}%`);
    return deepClone(this.params);
  }
  undo() {
    const state = this.history.undo();
    if (state === null) return null;
    this.applyParams(state);
    return deepClone(this.params);
  }
  redo() {
    const state = this.history.redo();
    if (state === null) return null;
    this.applyParams(state);
    return deepClone(this.params);
  }
  canUndo() { return this.history.canUndo(); }
  canRedo() { return this.history.canRedo(); }
  beginTransaction(label) {
    this.history.beginTransaction(label);
    return this;
  }
  commitTransaction() {
    this.history.commitTransaction();
    return this;
  }
  rollbackTransaction() {
    const rolled = this.history.rollbackTransaction();
    if (rolled) this.applyParams(this.history.peek());
    return rolled;
  }
  diffFrom(otherParams) {
    return diffStates(this.params, normalizePreset(otherParams));
  }
  setBypassed(bypassed) {
    this.bypassed = Boolean(bypassed);
    return this;
  }
  togglePedal(name) {
    const path = `${name}.enabled`;
    const current = this.getParam(path);
    if (current === undefined) throw new RangeError(`unknown pedal: ${name}`);
    this.setParam(path, !current, { label: `${name} ${!current ? 'on' : 'off'}`, coalesce: false });
    return !current;
  }
  reset() {
    this.gate.reset();
    this.compressor.reset();
    this.wah.reset();
    this.autoWah.reset();
    this.distortion.reset();
    this.preamp.reset();
    this.tone.reset();
    this.eq.reset();
    this.power.reset();
    this.cabinet.reset();
    this.chorus.reset();
    this.flanger.reset();
    this.phaser.reset();
    this.tremolo.reset();
    this.delay.reset();
    this.reverb.reset();
    this.springReverb.reset();
    this.limiter.reset();
    this.inputLevel = 0;
    this.outputLevel = 0;
    return this;
  }
  processSample(x) {
    if (this.bypassed) return x;
    const p = this.params;
    this.inputLevel = Math.max(Math.abs(x), this.inputLevel * 0.99999);
    let y = x * dbToGain(p.inputTrimDb ?? 0);
    y = this.gate.processSample(y);
    y = this.compressor.processSample(y);
    if (p.wah.enabled) {
      y = p.wah.mode === 'auto' ? this.autoWah.processSample(y) : this.wah.processSample(y);
    }
    y = this.distortion.processSample(y);
    y = this.preamp.processSample(y);
    y = this.tone.processSample(y);
    if (p.eq.enabled) y = this.eq.processSample(y);
    y = this.power.processSample(y);
    y = this.cabinet.processSample(y);
    y = this.chorus.processSample(y);
    y = this.flanger.processSample(y);
    y = this.phaser.processSample(y);
    y = this.tremolo.processSample(y);
    y = this.delay.processSample(y);
    if (p.reverb.type === 'spring') {
      y = this.springReverb.processSample(y);
    } else {
      y = this.reverb.processSample(y);
    }
    const expression = p.expression ?? 1;
    y *= clamp01(p.masterVolume ?? 0.8) * 1.25 * clamp01(expression);
    y = this.limiter.processSample(y);
    this.outputLevel = Math.max(Math.abs(y), this.outputLevel * 0.99999);
    this.samplesProcessed++;
    return y;
  }
  process(input, output) {
    const out = ensureOutput(input, output);
    if (this.bypassed) {
      for (let i = 0; i < input.length; i++) out[i] = input[i];
      return out;
    }
    const useBlockCabinet = input.length > 4096;
    if (!useBlockCabinet) {
      for (let i = 0; i < input.length; i++) out[i] = this.processSample(input[i]);
      return out;
    }
    const stage = new Float32Array(input.length);
    for (let i = 0; i < input.length; i++) {
      const p = this.params;
      let y = input[i] * dbToGain(p.inputTrimDb ?? 0);
      y = this.gate.processSample(y);
      y = this.compressor.processSample(y);
      if (p.wah.enabled) y = p.wah.mode === 'auto' ? this.autoWah.processSample(y) : this.wah.processSample(y);
      y = this.distortion.processSample(y);
      y = this.preamp.processSample(y);
      y = this.tone.processSample(y);
      if (p.eq.enabled) y = this.eq.processSample(y);
      y = this.power.processSample(y);
      stage[i] = y;
    }
    const cabbed = this.cabinet.process(stage);
    for (let i = 0; i < input.length; i++) {
      let y = cabbed[i];
      y = this.chorus.processSample(y);
      y = this.flanger.processSample(y);
      y = this.phaser.processSample(y);
      y = this.tremolo.processSample(y);
      y = this.delay.processSample(y);
      y = this.params.reverb.type === 'spring'
        ? this.springReverb.processSample(y)
        : this.reverb.processSample(y);
      y *= clamp01(this.params.masterVolume ?? 0.8) * 1.25 * clamp01(this.params.expression ?? 1);
      out[i] = this.limiter.processSample(y);
    }
    this.samplesProcessed += input.length;
    return out;
  }
  processStereo(leftIn, rightIn) {
    const left = this.process(leftIn);
    const rightAmpState = this.params;
    const right = this.process(rightIn);
    void rightAmpState;
    return { left, right };
  }
  renderOffline(input, options = {}) {
    return renderOffline(this, input, { sampleRate: this.sampleRate, ...options });
  }
  renderToWav(input, options = {}) {
    const rendered = this.renderOffline(input, options);
    const channels = options.stereo ? [rendered, rendered] : [rendered];
    return encodeWav(channels, this.sampleRate, options);
  }
  analyze(input, options = {}) {
    const rendered = options.render === false ? input : this.process(input);
    const analysis = analyzeBuffer(rendered, this.sampleRate);
    const fundamental = options.fundamentalHz ?? peakFrequency(rendered, this.sampleRate).frequency;
    const thd = fundamental > 20
      ? totalHarmonicDistortion(rendered, fundamental, this.sampleRate)
      : null;
    return { ...analysis, thd, preset: this.params.name };
  }
  handleMidiCc(cc, value, channel = 0) {
    const result = this.midi.handleCc(cc, value, channel);
    if (!result) return null;
    if (result.path === 'sustain') return result;
    if (result.path.startsWith('pedal.')) {
      const pedal = result.path.split('.')[1];
      const mapped = pedal === 'distortion' ? 'distortion' : pedal;
      this.setParam(`${mapped}.enabled`, Boolean(result.value), { coalesce: false });
      return result;
    }
    if (result.path === 'masterVolume' || result.path === 'expression') {
      this.setParam(result.path, result.value);
      return result;
    }
    this.setParam(result.path, result.value);
    return result;
  }
  handleMidiMessage(bytes) {
    const message = this.midi.handleMessage(bytes);
    if (!message) return null;
    if (message.type === 'controlChange' && message.path) {
      if (message.path === 'sustain') return message;
      if (message.path.startsWith('pedal.')) {
        const pedal = message.path.split('.')[1];
        this.setParam(`${pedal}.enabled`, Boolean(message.value), { coalesce: false });
      } else {
        this.setParam(message.path, message.value);
      }
    } else if (message.type === 'programChange') {
      const presetName = this.programBank.select(message.program);
      if (presetName) this.loadPreset(presetName);
      message.preset = presetName;
    }
    return message;
  }
  learnMidiCc(path) {
    this.midi.startLearn(path);
    return this;
  }
  meters() {
    return {
      inputPeak: this.inputLevel,
      outputPeak: this.outputLevel,
      gateOpen: this.gate.isOpen(),
      gateGainReductionDb: this.gate.gainReductionDb(),
      compressorGainReductionDb: this.compressor.currentGainReductionDb(),
      supplyVoltage: this.power.supplyVoltageLevel(),
      samplesProcessed: this.samplesProcessed,
    };
  }
  chainDescription() {
    const p = this.params;
    return AMP_CHAIN_ORDER.map((stage) => {
      const section = p[stage];
      const enabled = section && typeof section === 'object' && 'enabled' in section
        ? section.enabled
        : true;
      return { stage, enabled };
    });
  }
}
export function createAmp(sampleRate = 48000, presetName) {
  const amp = new GuitarAmp(sampleRate);
  if (presetName) {
    amp.loadPreset(presetName, { recordUndo: false });
    amp.history.clear(amp.getParams(), amp.getParams().name);
  }
  return amp;
}
export function renderPresetOffline(presetName, input, sampleRate = 48000, options = {}) {
  const amp = createAmp(sampleRate, presetName);
  return amp.renderOffline(input, options);
}
export function comparePresets(presetNames, input, sampleRate = 48000) {
  return presetNames.map((name) => {
    const amp = createAmp(sampleRate, name);
    const rendered = amp.process(new Float32Array(input));
    const analysis = analyzeBuffer(rendered, sampleRate);
    return {
      name,
      peak: analysis.peak,
      rms: analysis.rms,
      crestDb: analysis.crestDb,
      spectralCentroid: analysis.spectralCentroid,
      dominantFrequency: analysis.dominantFrequency,
    };
  });
}
