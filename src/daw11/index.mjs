export * from "./util.mjs";
export * from "./fft.mjs";
export * from "./tuning.mjs";
export * from "./string.mjs";
export * from "./harp.mjs";
export * from "./score.mjs";
export * from "./midi.mjs";
export * from "./mixer.mjs";
export * from "./reverb.mjs";
export * from "./wav.mjs";
export * from "./presets.mjs";
export * from "./analysis.mjs";
import { Harp } from "./harp.mjs";
import { Mixer, meterBuffer } from "./mixer.mjs";
import { ConvolutionReverb } from "./reverb.mjs";
import { compileScore } from "./score.mjs";
import { compiledScoreToSMF, parseSMF, writeSMF } from "./midi.mjs";
import { encodeWav, decodeWav } from "./wav.mjs";
import { analyzeBuffer, analyzeHarmonics } from "./analysis.mjs";
import { applyPresetToHarp, getPreset, presetMixerSettings } from "./presets.mjs";
import { normalizeBuffer } from "./util.mjs";
export const DAW11_VERSION = "1.0.0";
export const DAW11_NAME = "TempleOS-paw daw11 harp";
export class HarpStudio {
  constructor(options = {}) {
    this.sampleRate = options.sampleRate || 44100;
    this.harp = new Harp({ sampleRate: this.sampleRate, ...(options.harp || {}) });
    this.preset = null;
    this.reverb = null;
    this.mixer = new Mixer(this.sampleRate, options.mixer || {});
    this.mixer.addChannel("harp", { gainDb: 0, pan: 0, reverbSend: 0.32 });
    if (options.preset) {
      this.loadPreset(options.preset);
    } else {
      this.reverb = new ConvolutionReverb({
        sampleRate: this.sampleRate,
        preset: options.hall || "concertHall",
        wet: 0.32,
        dry: 0.9,
      });
    }
  }
  loadPreset(nameOrPreset) {
    const preset = applyPresetToHarp(this.harp, nameOrPreset);
    this.preset = preset;
    const settings = presetMixerSettings(preset);
    this.reverb = new ConvolutionReverb({
      sampleRate: this.sampleRate,
      rt60: settings.reverb.rt60,
      preDelayMs: settings.reverb.preDelayMs,
      diffusion: settings.reverb.diffusion,
      brightness: settings.reverb.brightness,
      wet: settings.reverb.wet,
      dry: settings.reverb.dry,
    });
    const channel = this.mixer.getChannel("harp");
    channel.reverbSend = settings.channel.reverbSend;
    channel.delaySend = settings.channel.delaySend;
    channel.eq.setGains(settings.channel.eq.lowDb, settings.channel.eq.midDb, settings.channel.eq.highDb);
    return preset;
  }
  setPedals(pedals) {
    return this.harp.setPedals(pedals);
  }
  pedalDiagram() {
    return this.harp.pedalDiagram();
  }
  compile(text, options = {}) {
    return compileScore(text, options);
  }
  renderScore(textOrCompiled, options = {}) {
    const compiled = typeof textOrCompiled === "string" ? compileScore(textOrCompiled, options) : textOrCompiled;
    const dry = this.harp.renderEvents(compiled.events, {
      durationSec: options.durationSec || compiled.durationSec + (options.tailSec ?? 1.6),
      tailSec: options.tailSec ?? 0.7,
    });
    const mixed = this.mix(dry, options);
    return {
      compiled,
      dry,
      buffer: mixed,
      meter: meterBuffer(mixed),
      analysis: options.analyze === false ? null : analyzeBuffer(mixed),
    };
  }
  renderEvents(events, options = {}) {
    const dry = this.harp.renderEvents(events, options);
    const mixed = this.mix(dry, options);
    return { dry, buffer: mixed, meter: meterBuffer(mixed) };
  }
  mix(dryBuffer, options = {}) {
    if (options.bypassMixer) {
      return dryBuffer;
    }
    const channel = this.mixer.getChannel("harp");
    const savedSend = channel.reverbSend;
    if (options.reverbSend !== undefined) {
      channel.reverbSend = options.reverbSend;
    }
    if (options.dryOnly) {
      channel.reverbSend = 0;
    }
    const mixed = this.mixer.mix(
      { harp: dryBuffer },
      {
        reverb: options.dryOnly ? null : this.reverb,
        reverbTailSec: options.reverbTailSec ?? 0.8,
        limit: options.limit,
      },
    );
    channel.reverbSend = savedSend;
    if (options.normalize) {
      normalizeBuffer(mixed, options.normalizePeak || 0.89);
    }
    return mixed;
  }
  glissando(options = {}) {
    const events = this.harp.glissandoEvents(options);
    return this.renderEvents(events, {
      durationSec: (options.startSec || 0) + (options.durationSec || 1.4) + (options.tailSec ?? 1.4),
      ...options,
    });
  }
  arpeggio(midis, options = {}) {
    const events = this.harp.arpeggioEvents(midis, options);
    let end = 0;
    for (const event of events) {
      end = Math.max(end, event.startSec + event.durationSec);
    }
    return this.renderEvents(events, { durationSec: end + (options.tailSec ?? 0.8), ...options });
  }
  exportWav(buffer, options = {}) {
    return encodeWav(buffer, {
      bitDepth: options.bitDepth || 16,
      metadata: {
        title: options.title || "TempleOS-paw Harp",
        artist: options.artist || "Osaka",
        software: "TempleOS-paw daw11",
        ...(options.metadata || {}),
      },
    });
  }
  exportMidi(compiledOrEvents, options = {}) {
    if (Array.isArray(compiledOrEvents)) {
      return writeSMF(compiledOrEvents, options);
    }
    return compiledScoreToSMF(compiledOrEvents, options);
  }
  importMidi(bytes) {
    return parseSMF(bytes);
  }
  importWav(bytes) {
    return decodeWav(bytes);
  }
  analyze(buffer, options = {}) {
    return analyzeBuffer(buffer, options);
  }
  analyzeHarmonics(buffer, fundamental, options = {}) {
    return analyzeHarmonics(buffer, this.sampleRate, fundamental, options);
  }
  describe() {
    return {
      name: DAW11_NAME,
      version: DAW11_VERSION,
      sampleRate: this.sampleRate,
      preset: this.preset ? this.preset.name : null,
      harp: this.harp.describe(),
      reverb: this.reverb ? this.reverb.describe() : null,
      mixer: this.mixer.describe(),
    };
  }
}
export function createHarpStudio(options = {}) {
  return new HarpStudio(options);
}
export function renderHarpScore(text, options = {}) {
  const studio = new HarpStudio(options);
  return studio.renderScore(text, options);
}
export function renderHarpScoreToWav(text, options = {}) {
  const studio = new HarpStudio(options);
  const result = studio.renderScore(text, options);
  return {
    ...result,
    wav: studio.exportWav(result.buffer, options),
    midi: studio.exportMidi(result.compiled, options),
  };
}
export function daw11Capabilities() {
  return {
    strings: 47,
    physicalModel: "extended Karplus-Strong with fractional delay, damping filter, stiffness allpass and modal soundboard",
    pedals: "seven double-action diatonic pedals, flat/natural/sharp",
    techniques: ["pluck", "glissando", "arpeggio", "harmonics", "bisbigliando", "tremolo", "rolled chord", "nail", "damping"],
    scoreCompiler: true,
    midiSmfImport: true,
    midiSmfExport: true,
    mixer: ["gain", "pan", "three-band EQ", "compression", "limiting", "delay send", "reverb send", "metering", "LUFS approximation"],
    reverb: "generated stereo hall impulse response with FFT overlap-add convolution",
    wavExport: [8, 16, 24, 32],
    analysis: ["FFT spectrum", "spectral peaks", "centroid", "rolloff", "flatness", "THD", "THD+N", "pitch", "onsets", "decay", "RT60"],
    dependencies: 0,
  };
}
export { getPreset };
