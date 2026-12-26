import { PatchBuilder } from "./registry.mjs";
import { makeStep, makeSteps, stepsFromDegrees } from "./sequencer.mjs";
function finish(builder, fromId, fromPort = "out", gain = 0.75) {
  builder.add("masterOutput", "master", { gain, softClip: true });
  builder.connect(fromId, fromPort, "master", "in");
  builder.output("master", "out");
  return builder.build();
}
function finishStereo(builder, fromId, gain = 0.75) {
  builder.add("masterOutput", "master", { gain, softClip: true });
  builder.connect(fromId, "outL", "master", "in");
  builder.connect(fromId, "outR", "master", "inR");
  builder.stereoOutput("master", "outL", "outR");
  return builder.build();
}
export function presetAcidBass(sampleRate = 44100) {
  const b = new PatchBuilder("acid-bass", sampleRate);
  const notes = [36, 36, 48, 36, 39, 36, 41, 36, 36, 36, 48, 46, 44, 41, 39, 36];
  const steps = notes.map((note, i) =>
    makeStep(note, { accent: i % 4 === 0, glide: i % 5 === 3 ? 0.06 : 0, velocity: i % 4 === 0 ? 1 : 0.8 }),
  );
  b.add("stepSequencer", "seq", { bpm: 132, division: 16, length: 16, steps, swing: 0.08 });
  b.add("vco", "osc", { waveform: "saw", amplitude: 0.9, driftAmount: 3 });
  b.add("ladderFilter", "filter", { cutoff: 320, resonance: 0.82, drive: 1.6, keyTracking: 0.4 });
  b.add("adsr", "env", { attack: 0.002, decay: 0.14, sustain: 0.15, release: 0.08 });
  b.add("attenuverter", "envToCutoff", { amount: 3.2 });
  b.add("vca", "amp", { gain: 0.9, response: "exp" });
  b.add("distortion", "drive", { drive: 2.2, type: "asym", tone: 5200, mix: 0.55, level: 0.75 });
  b.connect("seq", "voct", "osc", "voct");
  b.connect("seq", "voct", "filter", "voct");
  b.connect("seq", "gate", "env", "gate");
  b.connect("seq", "velocity", "env", "velocity");
  b.connect("env", "out", "envToCutoff", "in");
  b.connect("envToCutoff", "out", "filter", "cutoffCv");
  b.connect("osc", "out", "filter", "in");
  b.connect("filter", "out", "amp", "in");
  b.connect("env", "out", "amp", "cv");
  b.connect("amp", "out", "drive", "in");
  return finish(b, "drive", "out", 0.8);
}
export function presetWarmPad(sampleRate = 44100) {
  const b = new PatchBuilder("warm-pad", sampleRate);
  b.add("polySynth", "poly", {
    voices: 8,
    waveform: "saw",
    cutoff: 1400,
    resonance: 0.18,
    attack: 0.6,
    decay: 0.8,
    sustain: 0.75,
    release: 1.6,
    unison: 2,
    unisonSpread: 9,
    gain: 0.95,
    heldNotes: [48, 55, 60, 64],
  });
  b.add("lfo", "lfo", { waveform: "sine", rate: 0.12, depth: 0.7 });
  b.add("chorus", "chorus", { rate: 0.35, depth: 0.005, mix: 0.45, voices: 3 });
  b.add("reverb", "verb", { size: 0.85, damping: 0.55, mix: 0.38, preDelay: 0.03 });
  b.add("eq3", "eq", { lowDb: 2, midDb: -2, highDb: -3 });
  b.connect("lfo", "out", "poly", "cutoffCv");
  b.connect("poly", "outL", "chorus", "in");
  b.connect("poly", "outR", "chorus", "inR");
  b.connect("chorus", "outL", "verb", "in");
  b.connect("chorus", "outR", "verb", "inR");
  b.connect("verb", "out", "eq", "in");
  return finish(b, "eq", "out", 0.85);
}
export function presetPluckArp(sampleRate = 44100) {
  const b = new PatchBuilder("pluck-arp", sampleRate);
  b.add("arpeggiator", "arp", {
    bpm: 126,
    division: 16,
    mode: "upDown",
    octaves: 2,
    gateLength: 0.55,
    heldNotes: [57, 60, 64, 69],
  });
  b.add("vco", "osc", { waveform: "triangle", amplitude: 0.95 });
  b.add("vco", "osc2", { waveform: "sine", amplitude: 0.45, octave: 1, detuneCents: 4 });
  b.add("mixer", "mix", { level1: 0.85, level2: 0.5, master: 0.9 });
  b.add("stateVariableFilter", "filter", { cutoff: 900, resonance: 0.45, keyTracking: 0.7 });
  b.add("ad", "env", { attack: 0.002, decay: 0.32, curve: "exp" });
  b.add("attenuverter", "envAmt", { amount: 2.6 });
  b.add("vca", "amp", { gain: 0.95 });
  b.add("delay", "echo", { time: 0.357, feedback: 0.42, mix: 0.28, damping: 0.45, pingPong: true });
  b.connect("arp", "voct", "osc", "voct");
  b.connect("arp", "voct", "osc2", "voct");
  b.connect("arp", "voct", "filter", "voct");
  b.connect("arp", "gate", "env", "trigger");
  b.connect("osc", "out", "mix", "in1");
  b.connect("osc2", "out", "mix", "in2");
  b.connect("mix", "out", "filter", "in");
  b.connect("env", "out", "envAmt", "in");
  b.connect("envAmt", "out", "filter", "cutoffCv");
  b.connect("filter", "out", "amp", "in");
  b.connect("env", "out", "amp", "cv");
  b.connect("amp", "out", "echo", "in");
  return finish(b, "echo", "out", 0.85);
}
export function presetPwmStrings(sampleRate = 44100) {
  const b = new PatchBuilder("pwm-strings", sampleRate);
  b.add("midiRouter", "midi", { heldNotes: [55], glide: 0.02 });
  b.add("vco", "oscA", { waveform: "pwm", pulseWidth: 0.35, amplitude: 0.55, detuneCents: -7 });
  b.add("vco", "oscB", { waveform: "pwm", pulseWidth: 0.62, amplitude: 0.55, detuneCents: 7 });
  b.add("lfo", "pwmLfo", { waveform: "sine", rate: 0.22, depth: 0.55 });
  b.add("lfo", "pwmLfo2", { waveform: "triangle", rate: 0.17, depth: -0.45 });
  b.add("mixer", "mix", { level1: 0.8, level2: 0.8, pan1: -0.35, pan2: 0.35, master: 0.85 });
  b.add("ladderFilter", "filter", { cutoff: 2200, resonance: 0.22, keyTracking: 0.5 });
  b.add("dadsr", "env", { delay: 0.02, attack: 0.45, decay: 0.6, sustain: 0.8, release: 0.9 });
  b.add("vca", "amp", { gain: 0.9 });
  b.add("chorus", "chorus", { rate: 0.5, depth: 0.004, mix: 0.4, voices: 2 });
  b.connect("midi", "voct", "oscA", "voct");
  b.connect("midi", "voct", "oscB", "voct");
  b.connect("pwmLfo", "out", "oscA", "pwm");
  b.connect("pwmLfo2", "out", "oscB", "pwm");
  b.connect("oscA", "out", "mix", "in1");
  b.connect("oscB", "out", "mix", "in2");
  b.connect("mix", "out", "filter", "in");
  b.connect("midi", "gate", "env", "gate");
  b.connect("filter", "out", "amp", "in");
  b.connect("env", "out", "amp", "cv");
  b.connect("amp", "out", "chorus", "in");
  return finish(b, "chorus", "out", 0.85);
}
export function presetFmBell(sampleRate = 44100) {
  const b = new PatchBuilder("fm-bell", sampleRate);
  b.add("stepSequencer", "seq", {
    bpm: 92,
    division: 8,
    length: 8,
    steps: makeSteps([72, null, 76, null, 79, null, 76, 71]),
  });
  b.add("vco", "modulator", { waveform: "sine", amplitude: 1, octave: 1, semitone: 7 });
  b.add("vco", "carrier", { waveform: "sine", amplitude: 0.85, fmDepth: 2.8, fmMode: "expo" });
  b.add("ad", "modEnv", { attack: 0.001, decay: 0.9, curve: "exp" });
  b.add("vca", "modAmp", { gain: 1 });
  b.add("ad", "ampEnv", { attack: 0.002, decay: 1.8, curve: "exp" });
  b.add("vca", "amp", { gain: 0.95 });
  b.add("reverb", "verb", { size: 0.8, damping: 0.35, mix: 0.34 });
  b.connect("seq", "voct", "modulator", "voct");
  b.connect("seq", "voct", "carrier", "voct");
  b.connect("seq", "gate", "modEnv", "trigger");
  b.connect("seq", "gate", "ampEnv", "trigger");
  b.connect("modulator", "out", "modAmp", "in");
  b.connect("modEnv", "out", "modAmp", "cv");
  b.connect("modAmp", "out", "carrier", "fm");
  b.connect("carrier", "out", "amp", "in");
  b.connect("ampEnv", "out", "amp", "cv");
  b.connect("amp", "out", "verb", "in");
  return finish(b, "verb", "out", 0.85);
}
export function presetNoiseWind(sampleRate = 44100) {
  const b = new PatchBuilder("noise-wind", sampleRate);
  b.add("noise", "noise", { color: "pink", amplitude: 0.9, seed: 8181 });
  b.add("stateVariableFilter", "filter", { cutoff: 700, resonance: 0.72, mode: "bandpass" });
  b.add("lfo", "lfoA", { waveform: "sine", rate: 0.07, depth: 1.6 });
  b.add("lfo", "lfoB", { waveform: "triangle", rate: 0.043, depth: 0.9, offset: 0.2 });
  b.add("mixer", "cvMix", { level1: 0.7, level2: 0.5, master: 1 });
  b.add("vca", "amp", { gain: 0.85, offset: 0.55 });
  b.add("lfo", "ampLfo", { waveform: "sine", rate: 0.11, depth: 0.3, bipolar: false });
  b.add("reverb", "verb", { size: 0.92, damping: 0.6, mix: 0.45 });
  b.connect("noise", "out", "filter", "in");
  b.connect("lfoA", "out", "cvMix", "in1");
  b.connect("lfoB", "out", "cvMix", "in2");
  b.connect("cvMix", "out", "filter", "cutoffCv");
  b.connect("filter", "out", "amp", "in");
  b.connect("ampLfo", "out", "amp", "cv");
  b.connect("amp", "out", "verb", "in");
  return finish(b, "verb", "out", 0.9);
}
export function presetKickDrum(sampleRate = 44100) {
  const b = new PatchBuilder("kick-drum", sampleRate);
  const steps = Array.from({ length: 16 }, (_, i) => makeStep(36, { gate: i % 4 === 0, velocity: 1 }));
  b.add("stepSequencer", "seq", { bpm: 124, division: 16, length: 16, steps });
  b.add("ad", "pitchEnv", { attack: 0.001, decay: 0.09, curve: "exp" });
  b.add("attenuverter", "pitchAmt", { amount: 2.4 });
  b.add("vco", "osc", { waveform: "sine", amplitude: 1, freq: 55 });
  b.add("ad", "ampEnv", { attack: 0.001, decay: 0.34, curve: "exp" });
  b.add("vca", "amp", { gain: 1 });
  b.add("noise", "click", { color: "white", amplitude: 0.25, seed: 55 });
  b.add("ad", "clickEnv", { attack: 0.0005, decay: 0.018, curve: "exp" });
  b.add("vca", "clickAmp", { gain: 0.7 });
  b.add("mixer", "mix", { level1: 0.95, level2: 0.5, master: 0.9 });
  b.add("compressor", "comp", { thresholdDb: -14, ratio: 5, makeupDb: 2 });
  b.connect("seq", "gate", "pitchEnv", "trigger");
  b.connect("seq", "gate", "ampEnv", "trigger");
  b.connect("seq", "gate", "clickEnv", "trigger");
  b.connect("pitchEnv", "out", "pitchAmt", "in");
  b.connect("pitchAmt", "out", "osc", "voct");
  b.connect("osc", "out", "amp", "in");
  b.connect("ampEnv", "out", "amp", "cv");
  b.connect("click", "out", "clickAmp", "in");
  b.connect("clickEnv", "out", "clickAmp", "cv");
  b.connect("amp", "out", "mix", "in1");
  b.connect("clickAmp", "out", "mix", "in2");
  b.connect("mix", "out", "comp", "in");
  return finish(b, "comp", "out", 0.9);
}
export function presetSnareHat(sampleRate = 44100) {
  const b = new PatchBuilder("snare-hat", sampleRate);
  const steps = Array.from({ length: 16 }, (_, i) =>
    makeStep(60, { gate: i === 4 || i === 12 || i % 2 === 0, velocity: i === 4 || i === 12 ? 1 : 0.45 }),
  );
  b.add("stepSequencer", "seq", { bpm: 118, division: 16, length: 16, steps });
  b.add("noise", "noise", { color: "white", amplitude: 0.85, seed: 909 });
  b.add("biquadFilter", "snapFilter", { mode: "bandpass", freq: 1900, q: 0.8 });
  b.add("vco", "body", { waveform: "triangle", freq: 185, amplitude: 0.55 });
  b.add("ad", "env", { attack: 0.001, decay: 0.16, curve: "exp" });
  b.add("vca", "noiseAmp", { gain: 0.9 });
  b.add("vca", "bodyAmp", { gain: 0.8 });
  b.add("mixer", "mix", { level1: 0.85, level2: 0.6, master: 0.9 });
  b.add("reverb", "verb", { size: 0.45, damping: 0.4, mix: 0.18 });
  b.connect("seq", "gate", "env", "trigger");
  b.connect("seq", "velocity", "env", "velocity");
  b.connect("noise", "out", "snapFilter", "in");
  b.connect("snapFilter", "out", "noiseAmp", "in");
  b.connect("env", "out", "noiseAmp", "cv");
  b.connect("body", "out", "bodyAmp", "in");
  b.connect("env", "out", "bodyAmp", "cv");
  b.connect("noiseAmp", "out", "mix", "in1");
  b.connect("bodyAmp", "out", "mix", "in2");
  b.connect("mix", "out", "verb", "in");
  return finish(b, "verb", "out", 0.9);
}
export function presetDubDelayLead(sampleRate = 44100) {
  const b = new PatchBuilder("dub-delay-lead", sampleRate);
  b.add("midiRouter", "midi", { heldNotes: [69], glide: 0.08 });
  b.add("vco", "osc", { waveform: "square", amplitude: 0.6, pulseWidth: 0.42 });
  b.add("subOscillator", "sub", { waveform: "sine", octaveDown: 1, amplitude: 0.4 });
  b.add("mixer", "mix", { level1: 0.85, level2: 0.55, master: 0.9 });
  b.add("ladderFilter", "filter", { cutoff: 1500, resonance: 0.35, keyTracking: 0.6 });
  b.add("adsr", "env", { attack: 0.01, decay: 0.3, sustain: 0.65, release: 0.5 });
  b.add("vca", "amp", { gain: 0.9 });
  b.add("delay", "echo", { bpm: 84, syncDivision: 8, feedback: 0.58, mix: 0.42, damping: 0.55, pingPong: true });
  b.add("reverb", "verb", { size: 0.75, damping: 0.5, mix: 0.24 });
  b.connect("midi", "voct", "osc", "voct");
  b.connect("midi", "voct", "sub", "voct");
  b.connect("midi", "gate", "env", "gate");
  b.connect("osc", "out", "mix", "in1");
  b.connect("sub", "out", "mix", "in2");
  b.connect("mix", "out", "filter", "in");
  b.connect("filter", "out", "amp", "in");
  b.connect("env", "out", "amp", "cv");
  b.connect("amp", "out", "echo", "in");
  b.connect("echo", "out", "verb", "in");
  return finish(b, "verb", "out", 0.85);
}
export function presetSupersaw(sampleRate = 44100) {
  const b = new PatchBuilder("supersaw-unison", sampleRate);
  b.add("polySynth", "poly", {
    voices: 6,
    waveform: "saw",
    cutoff: 5200,
    resonance: 0.15,
    attack: 0.008,
    decay: 0.35,
    sustain: 0.8,
    release: 0.5,
    unison: 7,
    unisonSpread: 22,
    gain: 0.95,
    heldNotes: [53, 57, 60],
  });
  b.add("chorus", "chorus", { rate: 0.65, depth: 0.003, mix: 0.32, voices: 3 });
  b.add("eq3", "eq", { lowDb: -3, midDb: 1, highDb: 3 });
  b.add("compressor", "comp", { thresholdDb: -16, ratio: 3, makeupDb: 2 });
  b.add("delay", "echo", { time: 0.28, feedback: 0.3, mix: 0.2, damping: 0.4 });
  b.connect("poly", "outL", "chorus", "in");
  b.connect("poly", "outR", "chorus", "inR");
  b.connect("chorus", "out", "eq", "in");
  b.connect("eq", "out", "comp", "in");
  b.connect("comp", "out", "echo", "in");
  return finish(b, "echo", "out", 0.8);
}
export function presetRandomQuantized(sampleRate = 44100) {
  const b = new PatchBuilder("random-quantized", sampleRate);
  b.add("clock", "clock", { bpm: 112, division: 8, pulseWidth: 0.45 });
  b.add("noise", "noise", { color: "white", amplitude: 1, seed: 2718 });
  b.add("sampleHold", "sh", { glide: 0.01 });
  b.add("attenuverter", "range", { amount: 1.4, offset: -0.2 });
  b.add("quantizer", "quant", { scale: "hirajoshi", root: 2, octaveShift: 0 });
  b.add("vco", "osc", { waveform: "triangle", amplitude: 0.9 });
  b.add("vco", "osc2", { waveform: "sine", amplitude: 0.35, octave: 1 });
  b.add("mixer", "mix", { level1: 0.85, level2: 0.5, master: 0.9 });
  b.add("ad", "env", { attack: 0.004, decay: 0.42, curve: "exp" });
  b.add("vca", "amp", { gain: 0.92 });
  b.add("delay", "echo", { time: 0.402, feedback: 0.45, mix: 0.3, damping: 0.5 });
  b.connect("clock", "gate", "sh", "trigger");
  b.connect("noise", "cv", "sh", "in");
  b.connect("sh", "out", "range", "in");
  b.connect("range", "out", "quant", "in");
  b.connect("quant", "out", "osc", "voct");
  b.connect("quant", "out", "osc2", "voct");
  b.connect("clock", "gate", "env", "trigger");
  b.connect("osc", "out", "mix", "in1");
  b.connect("osc2", "out", "mix", "in2");
  b.connect("mix", "out", "amp", "in");
  b.connect("env", "out", "amp", "cv");
  b.connect("amp", "out", "echo", "in");
  return finish(b, "echo", "out", 0.85);
}
export function presetEuclideanGroove(sampleRate = 44100) {
  const b = new PatchBuilder("euclidean-groove", sampleRate);
  b.add("euclideanSequencer", "euclid", {
    bpm: 122,
    division: 16,
    pulses: 7,
    steps: 16,
    rotation: 1,
    rootNote: 41,
    scale: "minor",
    degrees: [0, 0, 3, 5, 7, 5, 3, 10],
    gateLength: 0.62,
  });
  b.add("monoSynthVoice", "voice", {
    waveform: "saw",
    cutoff: 520,
    resonance: 0.55,
    envAmount: 2.4,
    attack: 0.003,
    decay: 0.16,
    sustain: 0.35,
    release: 0.12,
    gain: 0.85,
  });
  b.add("distortion", "drive", { drive: 2.8, type: "soft", tone: 3600, mix: 0.5, level: 0.8 });
  b.add("delay", "echo", { time: 0.246, feedback: 0.34, mix: 0.22, damping: 0.5 });
  b.connect("euclid", "voct", "voice", "voct");
  b.connect("euclid", "gate", "voice", "gate");
  b.connect("euclid", "velocity", "voice", "velocity");
  b.connect("voice", "out", "drive", "in");
  b.connect("drive", "out", "echo", "in");
  return finish(b, "echo", "out", 0.85);
}
export function presetDroneCloud(sampleRate = 44100) {
  const b = new PatchBuilder("drone-cloud", sampleRate);
  b.add("vco", "oscA", { waveform: "sine", freq: 110, amplitude: 0.55, driftAmount: 6, driftRate: 0.2, seed: 11 });
  b.add("vco", "oscB", { waveform: "triangle", freq: 164.81, amplitude: 0.38, driftAmount: 8, driftRate: 0.15, seed: 22 });
  b.add("vco", "oscC", { waveform: "sine", freq: 220, amplitude: 0.32, detuneCents: 5, seed: 33 });
  b.add("vco", "oscD", { waveform: "sine", freq: 329.63, amplitude: 0.2, detuneCents: -4, seed: 44 });
  b.add("mixer", "mix", { level1: 0.9, level2: 0.7, level3: 0.6, level4: 0.45, pan1: -0.4, pan2: 0.3, pan3: -0.15, pan4: 0.45, master: 0.85 });
  b.add("lfo", "lfo", { waveform: "sine", rate: 0.05, depth: 0.5 });
  b.add("stateVariableFilter", "filter", { cutoff: 900, resonance: 0.3 });
  b.add("tremolo", "trem", { rate: 0.13, depth: 0.35 });
  b.add("reverb", "verb", { size: 0.95, damping: 0.65, mix: 0.5, preDelay: 0.05 });
  b.connect("oscA", "out", "mix", "in1");
  b.connect("oscB", "out", "mix", "in2");
  b.connect("oscC", "out", "mix", "in3");
  b.connect("oscD", "out", "mix", "in4");
  b.connect("mix", "out", "filter", "in");
  b.connect("lfo", "out", "filter", "cutoffCv");
  b.connect("filter", "out", "trem", "in");
  b.connect("trem", "out", "verb", "in");
  return finish(b, "verb", "out", 0.9);
}
export function presetDistortedLead(sampleRate = 44100) {
  const b = new PatchBuilder("distorted-lead", sampleRate);
  b.add("midiRouter", "midi", { heldNotes: [64], glide: 0.03 });
  b.add("vco", "osc", { waveform: "saw", amplitude: 0.75 });
  b.add("wavefolder", "folder", { amount: 1.7, mix: 0.45 });
  b.add("waveshaper", "shaper", { type: "asym", amount: 2.4, mix: 0.8, outputGain: 0.8 });
  b.add("ladderFilter", "filter", { cutoff: 2800, resonance: 0.3, keyTracking: 0.5 });
  b.add("adsr", "env", { attack: 0.004, decay: 0.25, sustain: 0.75, release: 0.35 });
  b.add("vca", "amp", { gain: 0.9 });
  b.add("phaser", "phaser", { rate: 0.32, depth: 0.65, mix: 0.35, feedback: 0.45, stages: 6 });
  b.add("delay", "echo", { time: 0.32, feedback: 0.38, mix: 0.24, damping: 0.45 });
  b.connect("midi", "voct", "osc", "voct");
  b.connect("midi", "gate", "env", "gate");
  b.connect("osc", "out", "folder", "in");
  b.connect("folder", "out", "shaper", "in");
  b.connect("shaper", "out", "filter", "in");
  b.connect("filter", "out", "amp", "in");
  b.connect("env", "out", "amp", "cv");
  b.connect("amp", "out", "phaser", "in");
  b.connect("phaser", "out", "echo", "in");
  return finish(b, "echo", "out", 0.8);
}
export function presetChiptuneArp(sampleRate = 44100) {
  const b = new PatchBuilder("chiptune-arp", sampleRate);
  const degrees = [0, 4, 7, 12, 7, 4, 0, 4, 9, 12, 16, 12, 7, 4, 2, 0];
  const steps = stepsFromDegrees(degrees, "major", 60, { gate: true, velocity: 0.85, length: 0.65 });
  b.add("stepSequencer", "seq", { bpm: 150, division: 16, length: 16, steps });
  b.add("vco", "osc", { waveform: "square", amplitude: 0.5, pulseWidth: 0.28 });
  b.add("subOscillator", "sub", { waveform: "square", octaveDown: 1, amplitude: 0.28 });
  b.add("mixer", "mix", { level1: 0.9, level2: 0.55, master: 0.85 });
  b.add("ad", "env", { attack: 0.001, decay: 0.14, curve: "linear" });
  b.add("vca", "amp", { gain: 0.95 });
  b.add("bitCrusher", "crush", { bits: 9, downsample: 2, mix: 0.55 });
  b.add("delay", "echo", { time: 0.2, feedback: 0.32, mix: 0.22, damping: 0.35 });
  b.connect("seq", "voct", "osc", "voct");
  b.connect("seq", "voct", "sub", "voct");
  b.connect("seq", "gate", "env", "trigger");
  b.connect("osc", "out", "mix", "in1");
  b.connect("sub", "out", "mix", "in2");
  b.connect("mix", "out", "amp", "in");
  b.connect("env", "out", "amp", "cv");
  b.connect("amp", "out", "crush", "in");
  b.connect("crush", "out", "echo", "in");
  return finish(b, "echo", "out", 0.85);
}
export function presetSubBass(sampleRate = 44100) {
  const b = new PatchBuilder("sub-bass", sampleRate);
  const notes = [33, null, 33, null, 36, null, 33, null, 31, null, 31, null, 38, 36, 33, null];
  b.add("stepSequencer", "seq", { bpm: 96, division: 16, length: 16, steps: makeSteps(notes) });
  b.add("vco", "sineOsc", { waveform: "sine", amplitude: 0.95 });
  b.add("vco", "triOsc", { waveform: "triangle", amplitude: 0.4, octave: 1, detuneCents: 3 });
  b.add("mixer", "mix", { level1: 0.95, level2: 0.5, master: 0.9 });
  b.add("ladderFilter", "filter", { cutoff: 420, resonance: 0.25, keyTracking: 0.8 });
  b.add("adsr", "env", { attack: 0.006, decay: 0.22, sustain: 0.7, release: 0.18 });
  b.add("vca", "amp", { gain: 0.98, response: "sqrt" });
  b.add("compressor", "comp", { thresholdDb: -12, ratio: 4, makeupDb: 1 });
  b.connect("seq", "voct", "sineOsc", "voct");
  b.connect("seq", "voct", "triOsc", "voct");
  b.connect("seq", "voct", "filter", "voct");
  b.connect("seq", "gate", "env", "gate");
  b.connect("sineOsc", "out", "mix", "in1");
  b.connect("triOsc", "out", "mix", "in2");
  b.connect("mix", "out", "filter", "in");
  b.connect("filter", "out", "amp", "in");
  b.connect("env", "out", "amp", "cv");
  b.connect("amp", "out", "comp", "in");
  return finish(b, "comp", "out", 0.9);
}
export function presetPhaserKeys(sampleRate = 44100) {
  const b = new PatchBuilder("phaser-keys", sampleRate);
  b.add("polySynth", "poly", {
    voices: 8,
    waveform: "triangle",
    cutoff: 2600,
    resonance: 0.2,
    attack: 0.005,
    decay: 0.7,
    sustain: 0.45,
    release: 0.9,
    unison: 2,
    unisonSpread: 6,
    gain: 0.95,
    heldNotes: [53, 57, 60, 65],
  });
  b.add("phaser", "phaser", { rate: 0.45, depth: 0.8, mix: 0.55, feedback: 0.55, stages: 6, baseFreq: 650 });
  b.add("chorus", "chorus", { rate: 0.4, depth: 0.004, mix: 0.3, voices: 2 });
  b.add("reverb", "verb", { size: 0.7, damping: 0.45, mix: 0.28 });
  b.connect("poly", "out", "phaser", "in");
  b.connect("phaser", "out", "chorus", "in");
  b.connect("chorus", "outL", "verb", "in");
  b.connect("chorus", "outR", "verb", "inR");
  return finishStereo(b, "verb", 0.85);
}
export function presetGenerativeAmbient(sampleRate = 44100) {
  const b = new PatchBuilder("generative-ambient", sampleRate);
  const degrees = [0, null, 4, 7, null, 9, 7, null, 4, null, 2, 4, null, 7, 11, 7];
  const steps = degrees.map((degree, i) => {
    if (degree === null) return makeStep(57, { gate: false });
    const note = 57 + [0, 2, 3, 5, 7, 8, 10][degree % 7] + Math.floor(degree / 7) * 12;
    return makeStep(note, { probability: 0.72, ratchet: i % 7 === 3 ? 2 : 1, velocity: 0.65 + (i % 3) * 0.12, length: 0.9 });
  });
  b.add("stepSequencer", "seq", { bpm: 76, division: 8, length: 16, steps, seed: 60606, swing: 0.12 });
  b.add("vco", "osc", { waveform: "sine", amplitude: 0.8, driftAmount: 5, seed: 606 });
  b.add("vco", "harmonic", { waveform: "triangle", amplitude: 0.28, octave: 2, detuneCents: -6 });
  b.add("mixer", "mix", { level1: 0.9, level2: 0.5, master: 0.9 });
  b.add("dadsr", "env", { delay: 0.01, attack: 0.18, decay: 0.8, sustain: 0.45, release: 1.2 });
  b.add("stateVariableFilter", "filter", { cutoff: 1600, resonance: 0.35, keyTracking: 0.5 });
  b.add("vca", "amp", { gain: 0.92 });
  b.add("delay", "echo", { time: 0.592, feedback: 0.52, mix: 0.36, damping: 0.6, pingPong: true });
  b.add("reverb", "verb", { size: 0.92, damping: 0.6, mix: 0.42, preDelay: 0.04 });
  b.connect("seq", "voct", "osc", "voct");
  b.connect("seq", "voct", "harmonic", "voct");
  b.connect("seq", "voct", "filter", "voct");
  b.connect("seq", "gate", "env", "gate");
  b.connect("seq", "velocity", "env", "velocity");
  b.connect("osc", "out", "mix", "in1");
  b.connect("harmonic", "out", "mix", "in2");
  b.connect("mix", "out", "filter", "in");
  b.connect("filter", "out", "amp", "in");
  b.connect("env", "out", "amp", "cv");
  b.connect("amp", "out", "echo", "in");
  b.connect("echo", "out", "verb", "in");
  return finish(b, "verb", "out", 0.88);
}
export function presetSyncLead(sampleRate = 44100) {
  const b = new PatchBuilder("sync-lead", sampleRate);
  b.add("midiRouter", "midi", { heldNotes: [62], glide: 0.015 });
  b.add("vco", "masterOsc", { waveform: "square", amplitude: 0.35 });
  b.add("vco", "slaveOsc", { waveform: "saw", amplitude: 0.75, semitone: 7, detuneCents: 8 });
  b.add("lfo", "sweep", { waveform: "triangle", rate: 0.18, depth: 0.35 });
  b.add("attenuverter", "sweepAmt", { amount: 120 });
  b.add("ladderFilter", "filter", { cutoff: 2400, resonance: 0.42, keyTracking: 0.6 });
  b.add("adsr", "env", { attack: 0.006, decay: 0.3, sustain: 0.72, release: 0.4 });
  b.add("vca", "amp", { gain: 0.9 });
  b.add("flanger", "flanger", { rate: 0.22, depth: 0.0025, mix: 0.38, feedback: 0.5 });
  b.connect("midi", "voct", "masterOsc", "voct");
  b.connect("midi", "voct", "slaveOsc", "voct");
  b.connect("masterOsc", "out", "slaveOsc", "sync");
  b.connect("sweep", "out", "sweepAmt", "in");
  b.connect("sweepAmt", "out", "slaveOsc", "detuneCv");
  b.connect("midi", "gate", "env", "gate");
  b.connect("slaveOsc", "out", "filter", "in");
  b.connect("filter", "out", "amp", "in");
  b.connect("env", "out", "amp", "cv");
  b.connect("amp", "out", "flanger", "in");
  return finish(b, "flanger", "out", 0.82);
}
export const PRESET_BUILDERS = Object.freeze({
  acidBass: presetAcidBass,
  warmPad: presetWarmPad,
  pluckArp: presetPluckArp,
  pwmStrings: presetPwmStrings,
  fmBell: presetFmBell,
  noiseWind: presetNoiseWind,
  kickDrum: presetKickDrum,
  snareHat: presetSnareHat,
  dubDelayLead: presetDubDelayLead,
  supersaw: presetSupersaw,
  randomQuantized: presetRandomQuantized,
  euclideanGroove: presetEuclideanGroove,
  droneCloud: presetDroneCloud,
  distortedLead: presetDistortedLead,
  chiptuneArp: presetChiptuneArp,
  subBass: presetSubBass,
  phaserKeys: presetPhaserKeys,
  generativeAmbient: presetGenerativeAmbient,
  syncLead: presetSyncLead,
});
export function presetNames() {
  return Object.keys(PRESET_BUILDERS);
}
export function buildPreset(name, sampleRate = 44100) {
  const builder = PRESET_BUILDERS[name];
  if (!builder) throw new RangeError(`unknown preset: ${name}`);
  return builder(sampleRate);
}
export function listPresets(sampleRate = 44100) {
  return presetNames().map((name) => {
    const graph = buildPreset(name, sampleRate);
    return { name, patchName: graph.name, modules: graph.modules.size, cables: graph.cables.length };
  });
}
