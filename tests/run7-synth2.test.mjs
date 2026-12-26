import test from "node:test";
import assert from "node:assert/strict";
import {
  midiToFreq, freqToMidi, noteNameToMidi, midiNoteName, scaleNotes, quantizeToScale,
  chordNotes, SeededRandom, peakOf, rmsOf,
  Wavetable, WavetableOscillator, buildDefaultWavetable, tableFromHarmonics,
  morphTables, sampleTable, NoiseGenerator, blepSaw, dftMagnitudes,
  AdsrEnvelope, MultiSegmentEnvelope, renderAdsrCurve, applyCurve,
  BiquadFilter, LadderFilter, StateVariableFilter, biquadCoefficients,
  Lfo, lfoShapeValue, ModulationMatrix,
  StereoDelay, Chorus, Distortion, distortionSample, FreeverbReverb, Compressor,
  Limiter, EffectsChain, Phaser, Flanger,
  PRESETS, listPresets, getPreset, validatePatch, morphPatches, randomPatch, defaultPatch,
  PolySynth, renderNoteOffline, renderChordOffline,
  Arpeggiator, arpeggioOrder, expandArpeggio, euclideanRhythm, StepSequencer, melodyFromScale, chordProgression,
  encodeWav, decodeWav, analyzeBuffer, renderEventsOffline, dominantFrequency,
} from "../src/synth2/index.mjs";

const SR = 44100;
function sineBuffer(freq, seconds, amp = 0.8) {
  const n = Math.round(seconds * SR);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = amp * Math.sin(2 * Math.PI * freq * i / SR);
  return out;
}

test("core pitch and note helpers", () => {
  assert.ok(Math.abs(midiToFreq(69) - 440) < 1e-9);
  assert.ok(Math.abs(freqToMidi(440) - 69) < 1e-9);
  assert.equal(noteNameToMidi("A4"), 69);
  assert.equal(noteNameToMidi("C#4"), 61);
  assert.equal(midiNoteName(60), "C4");
  assert.deepEqual(scaleNotes(60, "major", 1), [60, 62, 64, 65, 67, 69, 71, 72]);
  assert.equal(quantizeToScale(61, 60, "major"), 60);
  assert.deepEqual(chordNotes(60, "minor7"), [60, 63, 67, 70]);
  const rng = new SeededRandom(42);
  const a = [rng.next(), rng.next()];
  const rng2 = new SeededRandom(42);
  assert.deepEqual(a, [rng2.next(), rng2.next()]);
});

test("wavetable morphing and oscillator produce bounded periodic audio", () => {
  const wt = buildDefaultWavetable(1024);
  assert.equal(wt.frameCount(), 8);
  const s0 = wt.sample(0.25, 0);
  const s1 = wt.sample(0.25, 1);
  const mid = wt.sample(0.25, 0.5);
  assert.ok(Number.isFinite(s0) && Number.isFinite(s1) && Number.isFinite(mid));
  assert.ok(Math.abs(s0) <= 1.01 && Math.abs(s1) <= 1.01);
  const osc = new WavetableOscillator(wt, SR);
  osc.setFrequency(440);
  const buf = osc.processBlock(new Float32Array(SR / 10));
  assert.ok(rmsOf(buf) > 0.05);
  assert.ok(peakOf(buf) <= 1.05);
  const a = tableFromHarmonics([[1, 1, 0]], 256);
  const b = tableFromHarmonics([[1, 1, 0], [3, 0.5, 0]], 256);
  const m = morphTables(a, b, 0.5);
  assert.ok(Math.abs(sampleTable(m, 0.25)) > 0.3);
  const mags = dftMagnitudes(a, 4);
  assert.ok(mags[1] > 0.9 && mags[2] < 0.05);
  assert.ok(Math.abs(blepSaw(0.5, 0.01)) < 0.1);
  const noise = new NoiseGenerator(7, SR);
  let sum = 0;
  for (let i = 0; i < 4000; i++) sum += Math.abs(noise.pink());
  assert.ok(sum / 4000 > 0.01);
});

test("ADSR stages attack sustain release", () => {
  const env = new AdsrEnvelope(SR, { attack: 0.01, decay: 0.05, sustain: 0.6, release: 0.05 });
  env.noteOn(1, true);
  let peak = 0;
  for (let i = 0; i < SR * 0.2; i++) peak = Math.max(peak, env.process());
  assert.ok(peak > 0.95);
  assert.equal(env.stage, "sustain");
  assert.ok(Math.abs(env.level - 0.6) < 0.02);
  env.noteOff();
  for (let i = 0; i < SR * 0.2; i++) env.process();
  assert.equal(env.isActive(), false);
  assert.equal(applyCurve(0, "sCurve"), 0);
  assert.equal(applyCurve(1, "sCurve"), 1);
  const curve = renderAdsrCurve({ attack: 0.01, decay: 0.1, sustain: 0.5, release: 0.1 }, 0.5, SR, 0.3);
  assert.ok(peakOf(curve) > 0.9);
  const multi = new MultiSegmentEnvelope(SR, [{ time: 0.01, level: 1 }, { time: 0.05, level: 0.4 }]);
  multi.noteOn();
  for (let i = 0; i < SR * 0.1; i++) multi.process();
  assert.ok(Math.abs(multi.level - 0.4) < 0.02);
});

test("biquad lowpass attenuates highs, ladder and SVF are stable", () => {
  const lp = new BiquadFilter(SR, "lowpass", 500, 0.707);
  assert.ok(lp.magnitudeAt(100) > 0.9);
  assert.ok(lp.magnitudeAt(10000) < 0.05);
  const hp = new BiquadFilter(SR, "highpass", 2000, 0.707);
  assert.ok(hp.magnitudeAt(100) < 0.05);
  assert.ok(hp.magnitudeAt(10000) > 0.9);
  const coeffs = biquadCoefficients("peaking", SR, 1000, 1, 6);
  assert.ok(Number.isFinite(coeffs.b0));
  const ladder = new LadderFilter(SR, 800, 0.7, 1.5);
  const input = sineBuffer(200, 0.2);
  let outPeak = 0;
  for (const x of input) outPeak = Math.max(outPeak, Math.abs(ladder.process(x)));
  assert.ok(outPeak > 0.05 && outPeak < 3);
  const svf = new StateVariableFilter(SR, 1000, 0.5);
  let svfPeak = 0;
  for (const x of sineBuffer(440, 0.1)) svfPeak = Math.max(svfPeak, Math.abs(svf.process(x)));
  assert.ok(svfPeak > 0.05 && svfPeak < 3);
});

test("LFO shapes, fade and modulation matrix", () => {
  assert.ok(Math.abs(lfoShapeValue("sine", 0.25) - 1) < 1e-9);
  assert.equal(lfoShapeValue("square", 0.1), 1);
  const lfo = new Lfo(SR, { rateHz: 5, shape: "triangle", fadeIn: 0.1 });
  lfo.noteOn();
  let peak = 0;
  for (let i = 0; i < SR * 0.5; i++) peak = Math.max(peak, Math.abs(lfo.process()));
  assert.ok(peak > 0.8);
  const sh = new Lfo(SR, { rateHz: 10, shape: "sampleHold", seed: 3 });
  const vals = new Set();
  for (let i = 0; i < SR * 0.5; i++) vals.add(sh.process().toFixed(4));
  assert.ok(vals.size >= 3);
  const matrix = new ModulationMatrix();
  matrix.addRoute("lfo", "cutoff", 0.5);
  matrix.addRoute("env", "cutoff", 1);
  assert.equal(matrix.evaluate({ lfo: 1, env: 0.25 }).cutoff, 0.75);
});

test("effects delay chorus distortion reverb compressor limiter", () => {
  const delay = new StereoDelay(SR, { timeLeft: 0.01, timeRight: 0.01, feedback: 0.4, mix: 0.5 });
  let delayedEnergy = 0;
  for (let i = 0; i < SR * 0.1; i++) {
    const f = delay.process(i === 0 ? 1 : 0, i === 0 ? 1 : 0);
    if (i > SR * 0.009) delayedEnergy += Math.abs(f.left);
  }
  assert.ok(delayedEnergy > 0.1);
  const chorus = new Chorus(SR, { mix: 0.5 });
  let chorusPeak = 0;
  for (const x of sineBuffer(330, 0.2)) chorusPeak = Math.max(chorusPeak, Math.abs(chorus.process(x, x).left));
  assert.ok(chorusPeak > 0.1 && chorusPeak < 2);
  assert.ok(Math.abs(distortionSample(0.9, 4, "tanh")) > 0.9);
  assert.ok(Math.abs(distortionSample(0.1, 1, "hard")) <= 1);
  const dist = new Distortion(SR, { drive: 5, kind: "fold", mix: 1 });
  const d = dist.process(0.8, -0.8);
  assert.ok(Number.isFinite(d.left) && Math.abs(d.left) < 2);
  const crush = new Distortion(SR, { kind: "bitcrush", bits: 3, downsample: 4, mix: 1 });
  assert.ok(Number.isFinite(crush.process(0.37, 0.37).left));
  const reverb = new FreeverbReverb(SR, { mix: 0.6, roomSize: 0.8 });
  let tail = 0;
  for (let i = 0; i < SR * 0.5; i++) {
    const f = reverb.process(i === 0 ? 1 : 0, i === 0 ? 1 : 0);
    if (i > SR * 0.05) tail += Math.abs(f.left);
  }
  assert.ok(tail > 0.01);
  const comp = new Compressor(SR, { thresholdDb: -20, ratio: 8, makeupDb: 0 });
  let compPeak = 0;
  const compInput = sineBuffer(220, 0.3, 1);
  for (let i = 0; i < compInput.length; i++) {
    const y = comp.process(compInput[i], compInput[i]).left;
    if (i > SR * 0.1) compPeak = Math.max(compPeak, Math.abs(y));
  }
  assert.ok(compPeak < 0.95);
  const limiter = new Limiter(SR, -1);
  const limited = limiter.process(2, -2);
  assert.ok(Math.abs(limited.left) <= 0.9);
  for (const fx of [new Phaser(SR, {}), new Flanger(SR, {})]) {
    let p = 0;
    for (const x of sineBuffer(440, 0.1)) p = Math.max(p, Math.abs(fx.process(x, x).left));
    assert.ok(p > 0.01 && p < 3);
  }
  const chain = new EffectsChain(SR, { reverb: { enabled: true, mix: 0.3 }, delay: { enabled: true, mix: 0.2 } });
  const frame = chain.process(0.5, 0.5);
  assert.ok(Number.isFinite(frame.left));
});

test("presets valid, morph and randomize", () => {
  assert.ok(listPresets().length >= 36);
  assert.ok(listPresets("pad").length >= 5);
  for (const name of listPresets()) {
    assert.deepEqual(validatePatch(getPreset(name)), [], name);
  }
  const morphed = morphPatches(getPreset("cloudPad"), getPreset("acidBass"), 0.5);
  assert.deepEqual(validatePatch(morphed), []);
  assert.ok(morphed.filter.cutoff > 900 && morphed.filter.cutoff < 1600);
  const random = randomPatch(123, "lead");
  assert.deepEqual(validatePatch(random), []);
  assert.deepEqual(validatePatch(defaultPatch()), []);
});

test("poly synth notes, stealing, MIDI, sustain and pitch bend", () => {
  const synth = new PolySynth(SR, { patch: getPreset("sataLead"), maxVoices: 4 });
  synth.noteOn(60, 110);
  synth.noteOn(64, 100);
  synth.noteOn(67, 100);
  assert.equal(synth.activeVoiceCount(), 3);
  const block = synth.renderBlock(4410);
  assert.ok(rmsOf(block.left) > 0.005);
  assert.ok(peakOf(block.left) < 1.5);
  synth.noteOff(60); synth.noteOff(64); synth.noteOff(67);
  synth.renderBlock(SR);
  assert.equal(synth.activeVoiceCount(), 0);
  const small = new PolySynth(SR, { patch: getPreset("chipSquare"), maxVoices: 2, stealStrategy: "oldest" });
  small.noteOn(60, 100); small.renderBlock(100);
  small.noteOn(62, 100); small.renderBlock(100);
  small.noteOn(64, 100);
  assert.equal(small.activeVoiceCount(), 2);
  assert.ok(small.allocator.voices.some((v) => v.note === 64 && v.isActive()));
  const midi = new PolySynth(SR, { patch: getPreset("electricKeys"), maxVoices: 4 });
  assert.equal(midi.handleMidiBytes([0x90, 69, 100]).type, "noteOn");
  assert.equal(midi.activeVoiceCount(), 1);
  midi.handleMidiBytes([0xb0, 64, 127]);
  midi.handleMidiBytes([0x80, 69, 0]);
  midi.renderBlock(4410);
  assert.equal(midi.activeVoiceCount(), 1);
  midi.handleMidiBytes([0xb0, 64, 0]);
  midi.renderBlock(SR * 2);
  assert.equal(midi.activeVoiceCount(), 0);
  midi.handleMidiBytes([0xe0, 0, 127]);
  assert.ok(midi.allocator.voices[0].pitchBendSemitones > 1.9);
  midi.handleMidiBytes([0xb0, 1, 64]);
  assert.ok(midi.allocator.voices[0].modWheel > 0.4);
});

test("offline note and chord render", () => {
  const note = renderNoteOffline(getPreset("glassBell"), 72, 0.5, SR, 110);
  assert.equal(note.left.length, Math.round(0.5 * SR));
  assert.ok(rmsOf(note.left) > 0.003);
  assert.ok(peakOf(note.left) < 1.5);
  const chord = renderChordOffline(getPreset("cloudPad"), [60, 64, 67], 0.6, SR, 90);
  assert.ok(rmsOf(chord.left) > 0.003);
});

test("arpeggiator, euclidean and step sequencer", () => {
  assert.deepEqual(arpeggioOrder([67, 60, 64], "up"), [60, 64, 67]);
  assert.deepEqual(arpeggioOrder([60, 64, 67], "upDown"), [60, 64, 67, 64]);
  assert.deepEqual(arpeggioOrder([60, 64, 67], "down"), [67, 64, 60]);
  assert.equal(expandArpeggio([60, 64], "up", 2).length, 4);
  const arp = new Arpeggiator({ bpm: 120, mode: "up", octaves: 2, gate: 0.7 });
  arp.setNotes([60, 64, 67]);
  const events = arp.generateSteps(6);
  assert.deepEqual(events.map((e) => e.notes[0]), [60, 64, 67, 72, 76, 79]);
  assert.ok(events[0].gateSeconds > 0);
  assert.equal(euclideanRhythm(8, 3).filter(Boolean).length, 3);
  assert.equal(euclideanRhythm(16, 5).filter(Boolean).length, 5);
  const seq = new StepSequencer({
    bpm: 120,
    steps: [{ note: 60 }, null, { notes: [64, 67], velocity: 110 }, { note: 61 }],
    scaleRoot: 60, scaleName: "major",
  });
  const steps = seq.generateSteps(4);
  assert.equal(steps[0].notes[0], 60);
  assert.equal(steps[1].active, false);
  assert.deepEqual(steps[2].notes, [64, 67]);
  assert.equal(steps[3].notes[0], 60);
  const melody = melodyFromScale(60, "pentatonicMinor", 16, 9);
  assert.equal(melody.length, 16);
  for (const n of melody) assert.ok([0, 3, 5, 7, 10].includes(((n - 60) % 12 + 12) % 12));
  const prog = chordProgression(60, ["I", "vi", "IV", "V"]);
  assert.deepEqual(prog[0], [60, 64, 67]);
  assert.deepEqual(prog[1], [69, 72, 76]);
});

test("WAV encode/decode roundtrip and analysis", () => {
  const left = sineBuffer(440, 0.25, 0.7);
  const right = sineBuffer(440, 0.25, 0.5);
  for (const bits of [16, 24, 32]) {
    const wav = encodeWav(left, right, SR, bits);
    assert.equal(String.fromCharCode(...wav.slice(0, 4)), "RIFF");
    const decoded = decodeWav(wav);
    assert.equal(decoded.sampleRate, SR);
    assert.equal(decoded.channels, 2);
    assert.equal(decoded.frames, left.length);
    assert.ok(Math.abs(decoded.left[100] - left[100]) < 0.001);
  }
  const analysis = analyzeBuffer(left, SR);
  assert.ok(Math.abs(analysis.peak - 0.7) < 0.01);
  assert.ok(analysis.rms > 0.45 && analysis.rms < 0.55);
  const freq = dominantFrequency(sineBuffer(440, 0.5, 0.8), SR, 100, 1000);
  assert.ok(Math.abs(freq - 440) <= 4);
});

test("sequencer events render offline to WAV-ready audio", () => {
  const arp = new Arpeggiator({ bpm: 140, mode: "upDown", octaves: 1, gate: 0.75 });
  arp.setNotes([57, 60, 64]);
  const raw = arp.generateSteps(12);
  const events = raw.map((e, i) => ({ ...e, timeSeconds: i * e.durationSeconds }));
  const rendered = renderEventsOffline(getPreset("dreamArp"), events, 2, SR);
  assert.equal(rendered.left.length, 2 * SR);
  assert.ok(rmsOf(rendered.left) > 0.002);
  const wav = encodeWav(rendered.left, rendered.right, SR, 16);
  const decoded = decodeWav(wav);
  assert.equal(decoded.frames, 2 * SR);
});

import { fft, ifft, magnitudeSpectrum, peakFrequency, estimatePitchAutocorrelation, analyzeSpectrum, designLowpassFir, firFilter, chromagram } from "../src/synth2/analysis.mjs";
test("FFT, spectrum and pitch analysis", () => {
  const buf = sineBuffer(440, 0.25, 0.8);
  const spectrum = magnitudeSpectrum(buf, 4096);
  const peak = peakFrequency(spectrum.magnitudes, SR, spectrum.fftSize);
  assert.ok(Math.abs(peak.frequency - 440) < 12);
  const analysis = analyzeSpectrum(buf, SR, 4096);
  assert.ok(analysis.centroid > 300 && analysis.centroid < 900);
  assert.ok(analysis.flatness < 0.2);
  const pitch = estimatePitchAutocorrelation(sineBuffer(220, 0.2, 0.8), SR);
  assert.ok(Math.abs(pitch.frequency - 220) < 4);
  assert.ok(pitch.confidence > 0.7);
  const input = new Float64Array([0, 1, 0, -1, 0, 1, 0, -1]);
  const transformed = fft(input);
  const restored = ifft(transformed.real, transformed.imag);
  for (let i = 0; i < input.length; i++) assert.ok(Math.abs(restored.real[i] - input[i]) < 1e-9);
  const taps = designLowpassFir(1000, SR, 63);
  const filtered = firFilter(sineBuffer(8000, 0.1, 0.8), taps);
  assert.ok(rmsOf(filtered.slice(200)) < 0.2);
  const chroma = chromagram(sineBuffer(261.63, 0.25, 0.8), SR);
  assert.equal(chroma.indexOf(Math.max(...chroma)), 0);
});
