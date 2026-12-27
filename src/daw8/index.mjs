import { analyzeSignal } from './fft.mjs';
import { exportMidi, importMidi } from './midi.mjs';
import { resolvePreset, listPresets } from './presets.mjs';
import { renderChoir, renderChord, renderScore, renderUnison } from './render.mjs';
import { compileScore, scoreStats } from './score.mjs';
import { encodeWav, decodeWav } from './wav.mjs';
export * from './util.mjs';
export * from './vowels.mjs';
export * from './phonemes.mjs';
export * from './source.mjs';
export * from './formant.mjs';
export * from './sections.mjs';
export * from './score.mjs';
export * from './humanize.mjs';
export * from './mixer.mjs';
export * from './fft.mjs';
export * from './reverb.mjs';
export * from './wav.mjs';
export * from './midi.mjs';
export * from './presets.mjs';
export * from './render.mjs';
export class ChoirEngine {
  constructor(options = {}) {
    this.sampleRate = options.sampleRate ?? 44100;
    this.preset = resolvePreset(options.preset ?? 'chamber');
    this.seed = options.seed ?? 42;
    this.lang = options.lang ?? 'pl';
  }
  setPreset(preset) {
    this.preset = resolvePreset(preset);
    return this.preset;
  }
  listPresets() {
    return listPresets();
  }
  compile(score) {
    return compileScore({ lang: this.lang, ...score });
  }
  render(eventsOrCompiled, options = {}) {
    const renderOptions = { sampleRate: this.sampleRate, preset: this.preset, seed: this.seed, ...options };
    if (Array.isArray(eventsOrCompiled)) return renderChoir(eventsOrCompiled, renderOptions);
    return renderScore(eventsOrCompiled, renderOptions);
  }
  renderScoreToWav(score, options = {}) {
    const compiled = Array.isArray(score) || score.events ? score : this.compile(score);
    const rendered = this.render(compiled, options);
    const wav = encodeWav(rendered.buffer, {
      bitDepth: options.bitDepth ?? 16,
      metadata: { title: compiled.title || options.title || 'TempleOS-paw choir', artist: 'daw8 choir' },
    });
    return { wav, rendered, compiled };
  }
  chord(midis, options = {}) {
    return renderChord(midis, { sampleRate: this.sampleRate, preset: this.preset, seed: this.seed, ...options });
  }
  unison(midi, options = {}) {
    return renderUnison(midi, { sampleRate: this.sampleRate, preset: this.preset, seed: this.seed, ...options });
  }
  analyze(buffer) {
    const mono = buffer.channels[0];
    const middle = mono.slice(Math.floor(mono.length * 0.3), Math.floor(mono.length * 0.3) + 8192);
    return analyzeSignal(middle.length > 512 ? middle : mono, buffer.sampleRate);
  }
  exportMidi(eventsOrCompiled, options = {}) {
    const events = Array.isArray(eventsOrCompiled) ? eventsOrCompiled : eventsOrCompiled.events;
    return exportMidi(events, { bpm: options.bpm ?? 84, title: eventsOrCompiled.title, ...options });
  }
  importMidi(buffer) {
    return importMidi(buffer);
  }
  decodeWav(buffer) {
    return decodeWav(buffer);
  }
  stats(compiled) {
    return scoreStats(compiled);
  }
}
export function createChoirEngine(options = {}) {
  return new ChoirEngine(options);
}
export function quickChoirWav(score, options = {}) {
  const engine = createChoirEngine(options);
  return engine.renderScoreToWav(score, options).wav;
}
export const DAW8_VERSION = '17.8.0';
export const DAW8_SYSTEMS = [
  'formant-synthesis',
  'glottal-source',
  'breath-noise',
  'vibrato',
  'satb-divisi',
  'phonemes-pl-en',
  'articulations',
  'dynamics',
  'score-compiler',
  'humanization',
  'mixer',
  'convolution-hall',
  'wav-export',
  'fft-analysis',
  'midi-smf',
  'presets',
];
