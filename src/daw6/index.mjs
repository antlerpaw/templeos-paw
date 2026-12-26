export * from "./util.mjs";
export * from "./fft.mjs";
export * from "./instruments.mjs";
export * from "./karplus.mjs";
export * from "./bowed.mjs";
export * from "./score.mjs";
export * from "./humanize.mjs";
export * from "./midi.mjs";
export * from "./reverb.mjs";
export * from "./mixer.mjs";
export * from "./render.mjs";
export * from "./arrangement.mjs";
import { demoScore } from "./arrangement.mjs";
import { renderScoreToWav } from "./render.mjs";
import { writeMidi } from "./midi.mjs";
export const DAW6_VERSION = "15.6.0";
export const DAW6_FEATURES = Object.freeze([
  "karplus-strong",
  "bowed-waveguide",
  "ensemble-divisi",
  "vibrato-tremolo-pizzicato-spiccato-legato-glissando-harmonics",
  "score-arrangement",
  "midi-import-export",
  "humanization",
  "convolution-hall-reverb",
  "stereo-placement",
  "mixer-eq-compressor-limiter",
  "wav-export",
  "fft-analysis",
  "presets",
  "offline-render",
]);
export function renderDemo(options = {}) {
  const score = demoScore();
  const rendered = renderScoreToWav(score, { sampleRate: 22050, maxPlayersPerNote: 3, hall: "chamber", ...options });
  return { score, midi: writeMidi(score), ...rendered };
}
