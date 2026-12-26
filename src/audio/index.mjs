export * from './util.mjs';
export * from './notes.mjs';
export * from './oscillator.mjs';
export * from './envelope.mjs';
export * from './filter.mjs';
export * from './effects.mjs';
export * from './fft.mjs';
export * from './wav.mjs';
export * from './speaker.mjs';
export * from './synth.mjs';
export * from './mixer.mjs';
export * from './sequencer.mjs';
export * from './tracker.mjs';
import { WavetableSynth } from './synth.mjs';
import { SchroederReverb, SimpleDelay } from './effects.mjs';
import { Mixer } from './mixer.mjs';
import { encodeWavStereo } from './wav.mjs';
export function renderDemoStereo(opts = {}) {
  const sampleRate = opts.sampleRate ?? 44100;
  const synth = new WavetableSynth({
    sampleRate, waveform: 'sawtooth', cutoff: 2800,
    envelope: { attack: 0.01, decay: 0.2, sustain: 0.6, release: 0.3 },
  });
  const notes = [60, 64, 67, 72];
  for (const midi of notes) synth.noteOn(midi, 90);
  const dry = synth.render(Math.round(0.8 * sampleRate));
  synth.allNotesOff();
  const tail = synth.render(Math.round(0.4 * sampleRate));
  const mono = new Float32Array(dry.length + tail.length);
  mono.set(dry, 0);
  mono.set(tail, dry.length);
  const mixer = new Mixer({ sampleRate });
  mixer.addChannel('synth', { gainDb: -4, pan: 0 });
  mixer.addBus('reverb', new SchroederReverb({
    sampleRate, mix: 1, roomSize: 0.65,
  }), { gainDb: -14 });
  mixer.addBus('delay', new SimpleDelay({
    sampleRate, delayTime: 0.28, feedback: 0.32, mix: 1,
  }), { gainDb: -16, pan: 0.25 });
  mixer.getChannel('synth').setSend('reverb', 0.5);
  mixer.getChannel('synth').setSend('delay', 0.35);
  return mixer.mix({ synth: mono });
}
export function renderDemoWav(opts = {}) {
  const sampleRate = opts.sampleRate ?? 44100;
  const { left, right } = renderDemoStereo({ sampleRate });
  return encodeWavStereo(left, right, sampleRate);
}
