export * from "./util.mjs";
export * from "./temperament.mjs";
export * from "./stops.mjs";
export * from "./pipe.mjs";
export * from "./dsp.mjs";
export * from "./io.mjs";
export * from "./organ.mjs";
export * from "./score.mjs";
export * from "./presets.mjs";
import { Organ, createOrgan } from "./organ.mjs";
import { getPreset, listPresets } from "./presets.mjs";
import { compileScore } from "./score.mjs";
import { encodeWAV, encodeSMF, decodeSMF } from "./io.mjs";
import { analyzeBuffer } from "./dsp.mjs";
export const DAW10_VERSION = "1.0.0";
export const DAW10_NAME = "TempleOS-paw daw10 organ";
export function createOrganFromPreset(presetId, options = {}) {
  const preset = getPreset(presetId);
  const organ = createOrgan(options);
  organ.applyPreset(preset);
  return organ;
}
export function renderPresetScore(presetId, scoreText, options = {}) {
  const preset = getPreset(presetId);
  const organ = createOrganFromPreset(presetId, options);
  const compiled = compileScore(scoreText, {
    bpm: options.bpm ?? 100,
  });
  const rendered = organ.renderScore(compiled.events, {
    reverb: {
      hall: preset.hall,
      wet: preset.reverbWet,
    },
    normalize: options.normalize ?? true,
    tailSeconds: options.tailSeconds ?? 0.7,
  });
  return {
    preset,
    compiled,
    rendered,
    organ,
  };
}
export function renderToWav(presetId, scoreText, options = {}) {
  const result = renderPresetScore(presetId, scoreText, options);
  const wav = encodeWAV({
    channels: result.rendered.channels,
    sampleRate: result.rendered.sampleRate,
    bitDepth: options.bitDepth ?? 16,
  });
  return {
    wav,
    ...result,
  };
}
export function scoreToMidi(scoreText, options = {}) {
  const compiled = compileScore(scoreText, options);
  return encodeSMF(compiled.events, {
    bpm: compiled.bpm,
    ppq: options.ppq ?? 480,
    trackName: options.trackName ?? "TempleOS-paw Organ",
  });
}
export function midiToScoreEvents(bytes) {
  return decodeSMF(bytes);
}
export function analyzeOrganNote(presetId, midi, options = {}) {
  const organ = createOrganFromPreset(presetId, options);
  const buffer = organ.renderNote(
    {
      midi,
      division: options.division ?? "great",
      velocity: options.velocity ?? 0.85,
    },
    {
      durationSeconds: options.durationSeconds ?? 1.2,
      gateSeconds: options.gateSeconds ?? 1,
      mono: true,
    },
  );
  return analyzeBuffer(buffer, organ.sampleRate, {
    fundamentalFreq: organ.noteFreq(midi),
  });
}
export function daw10Info() {
  return {
    name: DAW10_NAME,
    version: DAW10_VERSION,
    presets: listPresets().length,
    divisions: ["great", "swell", "choir", "pedal"],
    features: [
      "additive physical pipe model",
      "principal flute string reed mixture mutation stops",
      "manuals and pedal with couplers",
      "drawbars with percussion",
      "chiff and key transient",
      "wind pressure sag",
      "tremulant and swell box",
      "historical temperaments",
      "score compiler",
      "MIDI SMF import export",
      "mixer with EQ pan limiter",
      "generated hall IR with FFT convolution",
      "WAV export",
      "FFT and THD analysis",
    ],
  };
}
export { Organ };
