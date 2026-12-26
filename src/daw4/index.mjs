export * from './util.mjs';
export * from './biquad.mjs';
export * from './fft.mjs';
export * from './waveshaper.mjs';
export * from './tonestack.mjs';
export * from './dynamics.mjs';
export * from './modulation.mjs';
export * from './delay.mjs';
export * from './reverb.mjs';
export * from './cabinet.mjs';
export * from './poweramp.mjs';
export * from './wah.mjs';
export * from './signal.mjs';
export * from './wav.mjs';
export * from './undo.mjs';
export * from './midi.mjs';
export * from './presets.mjs';
export * from './amp.mjs';
import { GuitarAmp, createAmp } from './amp.mjs';
import { AMP_PRESETS, listPresets } from './presets.mjs';
export const DAW4_VERSION = '1.0.0';
export const DAW4_MODULES = Object.freeze([
  'util', 'biquad', 'fft', 'waveshaper', 'tonestack', 'dynamics',
  'modulation', 'delay', 'reverb', 'cabinet', 'poweramp', 'wah',
  'signal', 'wav', 'undo', 'midi', 'presets', 'amp',
]);
export function daw4Info() {
  return {
    name: 'DAW4 Guitar Amp',
    version: DAW4_VERSION,
    modules: [...DAW4_MODULES],
    presetCount: AMP_PRESETS.length,
    presets: listPresets(),
  };
}
export default GuitarAmp;
export { GuitarAmp, createAmp };
