import assert from "node:assert/strict";
import test from "node:test";
import * as daw11 from "../src/daw11/index.mjs";
const SR = 22050;
function approx(actual, expected, tolerance, message) {
  assert.ok(Math.abs(actual - expected) <= tolerance, (message || "approx") + ": " + actual + " vs " + expected);
}
test("47 strings, range, colors and materials", () => {
  assert.equal(daw11.STRING_COUNT, 47);
  const strings = daw11.allStrings();
  assert.equal(strings.length, 47);
  assert.equal(strings[0].name, "C1");
  assert.equal(strings[46].name, "G7");
  assert.equal(strings[0].color, "red");
  assert.equal(strings[3].color, "blue");
  assert.equal(strings[0].material, "wire-wound");
  assert.ok(strings[0].lengthMeters > strings[46].lengthMeters);
  assert.ok(strings[46].freq > strings[0].freq);
  const range = daw11.harpRange();
  assert.equal(range.lowMidi, 24);
  assert.equal(range.highMidi, 103);
});
test("diatonic pedals change every octave of a letter", () => {
  const harp = daw11.createHarp({ sampleRate: SR });
  assert.equal(harp.pedalDiagram(), "D♮ C♮ B♮ | E♮ F♮ G♮ A♮");
  harp.setPedal("C", "sharp");
  assert.equal(daw11.stringMidi(0, harp.pedals), 25);
  assert.equal(daw11.stringMidi(7, harp.pedals), 37);
  assert.equal(daw11.stringMidi(21, harp.pedals), 61);
  harp.setPedal("C", -1);
  assert.equal(daw11.stringMidi(21, harp.pedals), 59);
  assert.deepEqual(daw11.parsePedalDiagram("D♭ C♯ B♮ | E♭ F♮ G♯ A♮"), { C: 1, D: -1, E: -1, F: 0, G: 1, A: 0, B: 0 });
});
test("key signatures and glissando pedal scales", () => {
  assert.deepEqual(daw11.pedalsForKey("Eb"), { C: 0, D: 0, E: -1, F: 0, G: 0, A: -1, B: -1 });
  assert.deepEqual(daw11.pedalsForKey("D"), { C: 1, D: 0, E: 0, F: 1, G: 0, A: 0, B: 0 });
  const whole = daw11.glissandoPitches("wholeTone", 21, 27);
  assert.deepEqual(whole.map((p) => p.midi), [60, 62, 64, 66, 68, 70, 72]);
  assert.ok(daw11.glissandoScaleNames().includes("diminished"));
  const solved = daw11.solvePedalsForNotes([61, 64, 68]);
  assert.equal(solved.possible, true);
  for (const midi of [61, 64, 68]) {
    assert.ok(daw11.isPlayableMidi(midi, solved.pedals));
  }
});
test("enharmonic spellings expose pedal alternatives", () => {
  const names = daw11.enharmonicSpellings(61).map((s) => s.name);
  assert.ok(names.includes("C#4"));
  assert.ok(names.includes("Db4"));
  assert.equal(daw11.noteNameToMidi("Eb4"), 63);
  assert.equal(daw11.midiToNoteName(63, true), "Eb4");
});
test("Karplus-Strong string sounds at pitch and decays", () => {
  const string = new daw11.HarpString(28, { sampleRate: 44100 });
  const mono = string.renderNote(0.8, { velocity: 0.9 });
  assert.ok(daw11.peakOf(mono) > 0.15);
  assert.ok(daw11.peakOf(mono) < 1);
  const dominant = daw11.dominantFrequency(mono.slice(0, 16384), 44100);
  approx(dominant.freq, string.freq, string.freq * 0.02, "string pitch");
  const early = daw11.rmsOf(mono, 0, 4410);
  const late = daw11.rmsOf(mono, 30000, 34410);
  assert.ok(late < early, "note should decay");
  assert.ok(daw11.karplusStrongDamping(440, 3) < 1);
  assert.ok(daw11.karplusStrongDamping(440, 3) > 0.99);
});
test("waveguide string and harmonic touch", () => {
  const waveguide = new daw11.WaveguideString(330, SR, { seed: 5 });
  const mono = waveguide.renderNote(0.4, { velocity: 0.8 });
  assert.ok(daw11.peakOf(mono) > 0.02);
  const harp = daw11.createHarp({ sampleRate: SR });
  const events = harp.harmonicEvents([72, 76], { harmonic: 2, stepSec: 0.3 });
  assert.equal(events[0].midi, 60);
  assert.equal(events[0].soundingMidi, 72);
  assert.equal(events[0].technique, "harmonic");
  const buffer = harp.renderEvents(events, { durationSec: 1 });
  assert.ok(daw11.bufferPeak(buffer) > 0.01);
  const string = new daw11.HarpString(21, { sampleRate: SR });
  const harmonicMono = string.renderNote(0.5, { harmonic: 2, velocity: 0.8 });
  const dominant = daw11.dominantFrequency(harmonicMono.slice(0, 8192), SR);
  approx(dominant.freq, string.freq * 2, string.freq * 0.08, "harmonic pitch");
});
test("harp renders stereo, sympathetic resonance and muting state", () => {
  const harp = daw11.createHarp({ sampleRate: SR, sympathetic: 0.4 });
  const buffer = harp.renderEvents([
    { type: "note", midi: 48, startSec: 0, durationSec: 1.4, velocity: 0.9 },
    { type: "note", midi: 60, startSec: 0.05, durationSec: 1.4, velocity: 0.8 },
    { type: "note", midi: 67, startSec: 0.1, durationSec: 1.4, velocity: 0.8 },
  ], { durationSec: 1.6 });
  assert.equal(buffer.channels.length, 2);
  assert.ok(daw11.bufferPeak(buffer) > 0.05);
  assert.ok(daw11.bufferPeak(buffer) < 1.5);
  harp.pluckMidi(60, { velocity: 0.8 });
  assert.ok(harp.activeStrings().length >= 1);
  harp.muteAll(10);
  const block = harp.processBlock(SR / 2);
  assert.ok(daw11.rmsOf(block.channels[0], 6000) < 0.01, "muted strings should fall silent");
});
test("glissando events sweep strings with curve and pedals", () => {
  const events = daw11.makeGlissandoEvents({ scale: "cMajor", fromIndex: 14, toIndex: 28, durationSec: 0.7, curve: "accelerate" });
  assert.equal(events[0].type, "pedal");
  const notes = events.filter((e) => e.type === "note");
  assert.equal(notes.length, 15);
  assert.equal(notes[0].stringIndex, 14);
  assert.equal(notes[14].stringIndex, 28);
  assert.ok(notes[14].startSec > notes[0].startSec);
  assert.ok(notes[14].velocity >= notes[0].velocity);
  const down = daw11.makeGlissandoEvents({ fromIndex: 28, toIndex: 14, direction: "down" });
  assert.equal(down[0].stringIndex, 28);
  const harp = daw11.createHarp({ sampleRate: SR });
  const buffer = harp.renderGlissando({ fromIndex: 14, toIndex: 32, durationSec: 0.5, tailSec: 0.5 });
  assert.ok(daw11.bufferPeak(buffer) > 0.03);
});
test("arpeggio patterns, chords, bisbigliando and tremolo", () => {
  assert.deepEqual(daw11.arpeggioOrder(4, "upDown", 8), [0, 1, 2, 3, 2, 1, 0, 1]);
  assert.deepEqual(daw11.arpeggioOrder(3, "alberti", 4), [0, 2, 1, 2]);
  const arp = daw11.makeArpeggioEvents([60, 64, 67], { pattern: "upDown", steps: 6, stepSec: 0.1 });
  assert.deepEqual(arp.map((e) => e.midi), [60, 64, 67, 64, 60, 64]);
  const chord = daw11.makeChordEvents([67, 60, 64], { spreadSec: 0.02 });
  assert.deepEqual(chord.map((e) => e.midi), [60, 64, 67]);
  assert.equal(chord[0].technique, "rolledChord");
  assert.equal(daw11.makeBisbigliandoEvents([60, 64, 67], { steps: 12 }).length, 12);
  assert.ok(daw11.makeTremoloEvents(69, { durationSec: 1, rateHz: 8 }).length >= 8);
});
test("score compiler: notes, chords, rests, dynamics, key", () => {
  const compiled = daw11.compileScore([
    "title Test",
    "tempo 120",
    "time 3/4",
    "key Eb",
    "dyn mf",
    "Eb4:q G4:q Bb4:q",
    "[Eb4 G4 Bb4]:h r:q",
  ].join("\n"));
  assert.equal(compiled.title, "Test");
  assert.equal(compiled.notes.length, 6);
  assert.equal(compiled.durationBeats, 6);
  approx(compiled.durationSec, 3, 1e-9);
  assert.equal(compiled.warnings.length, 0);
  assert.ok(compiled.notes.every((n) => n.playable));
});
test("score compiler: arp, gliss, harmonics, repeat, tie", () => {
  const compiled = daw11.compileScore([
    "tempo 96",
    "key C",
    "arp [C4 E4 G4]:8 x6 upDown",
    "gliss scale=cMajor C3..C5 dur=q",
    "harm C5:h r:q",
    "|: C4:q E4:q :|",
    "G4:q~ G4:q",
  ].join("\n"));
  assert.ok(compiled.notes.length > 20);
  assert.ok(compiled.notes.some((n) => n.technique === "glissando"));
  assert.ok(compiled.notes.some((n) => n.technique === "harmonic"));
  assert.ok(compiled.notes.some((n) => n.technique === "arpeggio"));
  const tied = compiled.notes.filter((n) => n.midi === 67);
  assert.ok(tied.some((n) => n.durationBeats >= 2));
  assert.equal(daw11.parseDuration("8"), 0.5);
  assert.equal(daw11.parseDuration("q."), 1.5);
  assert.equal(daw11.parseDuration("2"), 2);
});
test("score builder, transpose, quantize, validate, statistics", () => {
  const compiled = new daw11.ScoreBuilder({ bpm: 100 })
    .title("Built")
    .key("G")
    .note("G3", 1)
    .chord(["B3", "D4", "G4"], 2)
    .rest(1)
    .arpeggio([55, 59, 62], { steps: 6, stepBeats: 0.5 })
    .harmonic("G5", 2)
    .build();
  assert.ok(compiled.notes.length >= 11);
  const transposed = daw11.transposeEvents(compiled.events, 2);
  assert.equal(transposed.find((e) => e.type === "note").midi, 57);
  const quantized = daw11.quantizeEvents([{ type: "note", midi: 60, startBeat: 0.31 }], 0.25);
  approx(quantized[0].startBeat, 0.25, 1e-9);
  const stats = daw11.scoreStatistics(compiled);
  assert.equal(stats.noteCount, compiled.notes.length);
  assert.ok(stats.pitchRange.high > stats.pitchRange.low);
  assert.equal(daw11.validateScore(compiled).valid, true);
  const text = daw11.eventsToScoreText(compiled);
  assert.ok(text.includes("title Built"));
});
test("example scores compile cleanly", () => {
  for (const score of Object.values(daw11.EXAMPLE_SCORES)) {
    const compiled = daw11.compileScore(score);
    assert.ok(compiled.notes.length > 20);
    assert.equal(compiled.warnings.length, 0);
    assert.ok(compiled.durationSec > 3);
  }
});
test("FFT, windows, convolution and overlap-add agree", () => {
  const real = new Float64Array([1, 0, 0, 0]);
  const imag = new Float64Array(4);
  daw11.fft(real, imag);
  assert.deepEqual([...real], [1, 1, 1, 1]);
  const sine = new Float32Array(8192);
  for (let i = 0; i < sine.length; i++) {
    sine[i] = Math.sin((2 * Math.PI * 440 * i) / SR);
  }
  approx(daw11.dominantFrequency(sine, SR).freq, 440, 3);
  assert.equal(daw11.windowCoefficients("hann", 5)[2], 1);
  assert.deepEqual([...daw11.convolveFFT([1, 2, 3], [1, 1])].map((v) => Math.round(v)), [1, 3, 5, 3]);
  assert.deepEqual([...daw11.convolveDirect([1, 2, 3], [1, 1])], [1, 3, 5, 3]);
  const ola = new daw11.OverlapAddConvolver(new Float32Array([0.5, 0.25]), 64);
  const out = ola.processBlock(new Float32Array([1, 0, 0, 0]));
  approx(out[0], 0.5, 1e-6);
  approx(out[1], 0.25, 1e-6);
  assert.ok(daw11.spectralCentroid(sine, SR) > 300);
  assert.ok(daw11.spectralFlatness(sine) < 0.2);
});
test("THD separates sine from square wave", () => {
  const sine = new Float32Array(16384);
  const square = new Float32Array(16384);
  for (let i = 0; i < sine.length; i++) {
    sine[i] = Math.sin((2 * Math.PI * 440 * i) / SR) * 0.8;
    square[i] = Math.sign(Math.sin((2 * Math.PI * 440 * i) / SR)) * 0.7;
  }
  assert.ok(daw11.totalHarmonicDistortion(sine, SR, 440).thdPercent < 0.1);
  assert.ok(daw11.totalHarmonicDistortion(square, SR, 440).thdPercent > 25);
  assert.ok(daw11.thdPlusNoise(sine, SR, 440).db < -25);
  const peaks = daw11.findSpectralPeaks(sine, SR, { maxPeaks: 4 });
  approx(peaks[0].freq, 440, 5);
});
test("MIDI SMF export/import round trip with tempo and program", () => {
  const compiled = daw11.compileScore("title Midi Test; tempo 120; key C; C4:q E4:q [G4 B4]:h");
  const bytes = daw11.compiledScoreToSMF(compiled, { trackName: "Harp" });
  assert.equal(String.fromCharCode(...bytes.slice(0, 4)), "MThd");
  const parsed = daw11.parseSMF(bytes);
  assert.equal(parsed.format, 1);
  assert.equal(parsed.ppq, 480);
  assert.equal(parsed.notes.length, 4);
  assert.deepEqual(parsed.notes.map((n) => n.midi), [60, 64, 67, 71]);
  approx(parsed.notes[1].startSec, 0.5, 1e-6);
  approx(parsed.notes[2].durationSec, 1, 1e-6);
  const summary = daw11.midiFileSummary(bytes);
  assert.equal(summary.noteCount, 4);
  assert.ok(summary.programs.some((p) => p.program === daw11.MIDI_PROGRAM_HARP));
  assert.deepEqual(daw11.decodeVarLen(Uint8Array.from(daw11.encodeVarLen(8192)), 0).value, 8192);
  const imported = daw11.importSMFToEvents(bytes, { transpose: 12 });
  assert.equal(imported.events[0].midi, 72);
});
test("MIDI format 0 and running-status style parsing errors", () => {
  const bytes = daw11.writeSMF([
    { type: "note", midi: 69, startBeat: 0, durationBeats: 1, velocity: 0.9 },
  ], { format: 0, bpm: 60 });
  const parsed = daw11.parseSMF(bytes);
  assert.equal(parsed.format, 0);
  assert.equal(parsed.notes[0].midi, 69);
  approx(parsed.notes[0].durationSec, 1, 1e-6);
  assert.throws(() => daw11.parseSMF(new Uint8Array([1, 2, 3])), /too short/);
});
test("hall IR generation, RT60 estimate and FFT convolution reverb", () => {
  const ir = daw11.generateHallIR({ sampleRate: SR, preset: "concertHall", seed: 7 });
  assert.equal(ir.channels.length, 2);
  assert.ok(ir.duration > 2);
  assert.ok(daw11.bufferPeak(ir) > 0.01);
  assert.ok(Math.abs(daw11.stereoIrCorrelation(ir)) < 0.5);
  const estimate = daw11.estimateRt60FromIR(ir);
  assert.ok(estimate.rt60 > 1.5 && estimate.rt60 < 5, "rt60 " + estimate.rt60);
  const dry = daw11.createBuffer(SR, 0.5, 2);
  dry.channels[0][100] = 0.9;
  dry.channels[1][100] = 0.9;
  const reverb = new daw11.ConvolutionReverb({ sampleRate: SR, ir, wet: 0.5, dry: 0.9 });
  const wet = reverb.processBuffer(dry);
  assert.ok(wet.duration > dry.duration);
  assert.ok(daw11.bufferPeak(wet) > 0.1);
  const tailRms = daw11.rmsOf(wet.channels[0], SR, SR + 4000);
  assert.ok(tailRms > 0.0005, "reverb tail should ring");
  assert.ok(daw11.hallPresetNames().includes("cathedral"));
  assert.ok(daw11.earlyReflectionPattern(24, SR).length >= 6);
});
test("Schroeder reverb fallback processes stereo", () => {
  const buffer = daw11.createBuffer(SR, 0.4, 2);
  for (let i = 0; i < 2000; i++) {
    buffer.channels[0][i] = Math.sin(i * 0.2) * Math.exp(-i / 500);
    buffer.channels[1][i] = buffer.channels[0][i];
  }
  const out = new daw11.SchroederReverb(SR, { wet: 0.3 }).processBuffer(buffer);
  assert.equal(out.length, buffer.length);
  assert.ok(daw11.bufferPeak(out) > 0.01);
});
test("mixer EQ, compression, limiting, metering and sends", () => {
  const mixer = new daw11.Mixer(SR, {});
  mixer.addChannel("harp", {
    gainDb: -3,
    pan: -0.2,
    reverbSend: 0.3,
    eq: { lowDb: 2, midDb: 0, highDb: 2 },
    compressor: { thresholdDb: -18, ratio: 3 },
  });
  const dry = daw11.createBuffer(SR, 0.6, 2);
  for (let i = 0; i < dry.length; i++) {
    const value = Math.sin((2 * Math.PI * 440 * i) / SR) * 0.7 * Math.exp(-i / (SR * 0.3));
    dry.channels[0][i] = value;
    dry.channels[1][i] = value;
  }
  const reverb = new daw11.ConvolutionReverb({ sampleRate: SR, preset: "chamber", durationSec: 0.8, wet: 0.4, dry: 0 });
  const mixed = mixer.mix({ harp: dry }, { reverb, reverbTailSec: 0.3 });
  const meter = daw11.meterBuffer(mixed);
  assert.ok(meter.peak <= 0.92);
  assert.ok(meter.rms > 0.01);
  assert.ok(Number.isFinite(daw11.approximateLufs(mixed)));
  const width = daw11.stereoWidth(mixed);
  assert.ok(width.correlation > -1 && width.correlation <= 1);
  const eq = new daw11.ThreeBandEq(SR, {});
  eq.setGains(6, 0, 6);
  assert.ok(eq.magnitudeAt(100) > eq.magnitudeAt(1000));
  const limiter = new daw11.Limiter(SR, { ceilingDb: -6 });
  const loud = daw11.bufferFromChannels(SR, [new Float32Array([2, -2, 2, -2])]);
  assert.ok(daw11.bufferPeak(limiter.processBuffer(loud)) <= 0.51);
});
test("WAV encode/decode 16, 24 and float with metadata", () => {
  const buffer = daw11.createBuffer(SR, 0.25, 2);
  for (let i = 0; i < buffer.length; i++) {
    buffer.channels[0][i] = Math.sin(i * 0.1) * 0.5;
    buffer.channels[1][i] = Math.cos(i * 0.1) * 0.5;
  }
  for (const bitDepth of [16, 24, 32]) {
    const bytes = daw11.encodeWav(buffer, { bitDepth, metadata: { title: "Cloud", artist: "Osaka" } });
    assert.ok(daw11.isWavBytes(bytes));
    const decoded = daw11.decodeWav(bytes);
    assert.equal(decoded.sampleRate, SR);
    assert.equal(decoded.channels.length, 2);
    assert.equal(decoded.length, buffer.length);
    assert.equal(decoded.metadata.title, "Cloud");
    approx(decoded.channels[0][100], buffer.channels[0][100], 0.001);
    assert.equal(daw11.wavInfo(bytes).bitDepth, bitDepth);
  }
});
test("presets list, apply, morph, random and serialize", () => {
  assert.ok(daw11.HARP_PRESETS.length >= 12);
  assert.ok(daw11.listPresets("hall").length >= 2);
  const harp = daw11.createHarp({ sampleRate: SR });
  const applied = daw11.applyPresetToHarp(harp, "Whole Tone Dream");
  assert.equal(applied.name, "Whole Tone Dream");
  assert.equal(harp.pedals.F, 1);
  const morph = daw11.morphPresets("Concert Hall", "Glass Harmonics", 0.5);
  approx(morph.params.brightness, 0.7, 1e-9);
  assert.equal(daw11.validatePreset(morph).valid, true);
  const randomA = daw11.randomPreset(42);
  const randomB = daw11.randomPreset(42);
  assert.deepEqual(randomA.params, randomB.params);
  const roundTrip = daw11.presetFromJSON(daw11.presetToJSON("Celtic Mist"));
  assert.equal(roundTrip.name, "Celtic Mist");
  assert.ok(daw11.nearestPreset(roundTrip).distance < 0.01);
  assert.ok(daw11.presetMixerSettings("Concert Hall").reverb.rt60 > 2);
});
test("analysis: pitch, harmonics, onsets, decay, quality", () => {
  const harp = daw11.createHarp({ sampleRate: SR });
  const buffer = harp.renderEvents([
    { type: "note", midi: 69, startSec: 0, durationSec: 1.2, velocity: 0.9 },
    { type: "note", midi: 72, startSec: 0.45, durationSec: 1, velocity: 0.85 },
  ], { durationSec: 1.5 });
  const analysis = daw11.analyzeBuffer(buffer);
  assert.ok(analysis.peak > 0.03);
  assert.ok(analysis.channels[0].spectralCentroid > 200);
  assert.ok(analysis.pitch.freq > 300 && analysis.pitch.freq < 600);
  const harmonics = daw11.analyzeHarmonics(buffer, SR, 440);
  assert.equal(harmonics.harmonics.length, 10);
  assert.ok(harmonics.thdPercent > 0.5);
  const spectrum = daw11.analyzeSpectrum(buffer, SR, { maxPeaks: 8 });
  assert.ok(spectrum.peaks.length >= 1);
  assert.equal(spectrum.bands.length, 10);
  const onsets = daw11.detectOnsets(buffer);
  assert.ok(onsets.length >= 1);
  assert.ok(daw11.dynamicRange(buffer).rangeDb > 3);
  assert.equal(typeof daw11.qualityReport(buffer).ok, "boolean");
});
test("studio facade renders score to buffer, WAV and MIDI", () => {
  const studio = daw11.createHarpStudio({ sampleRate: SR, preset: "Concert Hall" });
  const result = studio.renderScore("tempo 96; key C; arp [C4 E4 G4 C5]:8 x8 upDown; [C4 E4 G4]:h", { analyze: true });
  assert.ok(result.buffer.duration > 2);
  assert.ok(result.meter.peak <= 0.92);
  assert.ok(result.analysis.peak > 0.01);
  const wav = studio.exportWav(result.buffer, { title: "Studio Test" });
  assert.ok(daw11.isWavBytes(wav));
  assert.equal(studio.importWav(wav).metadata.title, "Studio Test");
  const midi = studio.exportMidi(result.compiled);
  assert.ok(studio.importMidi(midi).notes.length >= 8);
  const gliss = studio.glissando({ fromIndex: 18, toIndex: 34, durationSec: 0.5, tailSec: 0.6 });
  assert.ok(daw11.bufferPeak(gliss.buffer) > 0.01);
  const description = studio.describe();
  assert.equal(description.harp.stringCount, 47);
  assert.equal(description.preset, "Concert Hall");
  assert.equal(daw11.daw11Capabilities().dependencies, 0);
});
test("renderHarpScoreToWav convenience path", () => {
  const result = daw11.renderHarpScoreToWav("tempo 100; key G; G3:q B3:q D4:q G4:q", {
    sampleRate: SR,
    analyze: false,
  });
  assert.ok(daw11.isWavBytes(result.wav));
  assert.equal(daw11.parseSMF(result.midi).notes.length, 4);
  assert.ok(result.buffer.duration > 2);
});
test("utility buffers, pan law, filters and deterministic RNG", () => {
  const a = new daw11.SeededRandom(123);
  const b = new daw11.SeededRandom(123);
  assert.equal(a.float(), b.float());
  const gains = daw11.panGains(0);
  approx(gains.left, Math.SQRT1_2, 1e-9);
  approx(gains.right, Math.SQRT1_2, 1e-9);
  const buffer = daw11.createBuffer(SR, 0.1, 2);
  buffer.channels[0].fill(0.5);
  daw11.normalizeBuffer(buffer, 0.25);
  approx(daw11.bufferPeak(buffer), 0.25, 1e-6);
  const lowpass = new daw11.OnePoleLowpass(SR, 500);
  assert.ok(lowpass.process(1) < 1);
  const biquad = new daw11.Biquad("lowpass", SR, 1000);
  assert.ok(biquad.magnitudeAt(100) > biquad.magnitudeAt(8000));
  assert.equal(daw11.dbToGain(0), 1);
  approx(daw11.midiToFreq(69), 440, 1e-9);
});
