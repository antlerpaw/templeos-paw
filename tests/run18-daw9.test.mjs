import { test } from "node:test";
import assert from "node:assert/strict";
import * as daw9 from "../src/daw9/index.mjs";

const SR = 22050;

test("88 keys layout: 52 white, 36 black, A0..C8", () => {
  const layout = daw9.keyboardLayout();
  assert.equal(layout.keys.length, 88);
  assert.equal(layout.whiteCount, 52);
  assert.equal(layout.blackCount, 36);
  assert.equal(layout.keys[0].name, "A0");
  assert.equal(layout.keys[87].name, "C8");
  assert.ok(layout.totalWidthMm > 1200 && layout.totalWidthMm < 1250);
  assert.equal(daw9.isPianoKey(21), true);
  assert.equal(daw9.isPianoKey(20), false);
  assert.equal(daw9.foldToPiano(9), 21);
});

test("temperaments: equal exact, meantone pure third, werckmeister differs", () => {
  assert.ok(Math.abs(daw9.tunedFreq(69, { temperament: "equal" }) - 440) < 1e-9);
  const meantone = daw9.temperamentReport("meantone");
  assert.ok(Math.abs(meantone.thirdErrorCents) < 1.5, `third err ${meantone.thirdErrorCents}`);
  const equal = daw9.temperamentReport("equal");
  assert.ok(Math.abs(equal.thirdErrorCents - 13.69) < 0.5);
  const werk = daw9.temperamentReport("werckmeister3");
  assert.ok(werk.maxDeviationCents > 3);
  assert.ok(daw9.listTemperaments().length >= 9);
  assert.throws(() => daw9.getTemperament("nope"), /unknown temperament/);
  const table = daw9.buildTuningTable({ temperament: "vallotti", stretch: 0.5 });
  assert.equal(table.length, 88);
  assert.ok(table[87].deviationCents > 5, "stretch sharpens treble");
  assert.ok(table[0].deviationCents < -5, "stretch flattens bass");
  assert.ok(Math.abs(daw9.tunedFreq(69, { a4: 415.3 }) - 415.3) < 1e-6);
});

test("inharmonic strings: partials stretched, wound bass, unisons", () => {
  const spec = daw9.describeString(33, daw9.midiToFreq(33), { velocity01: 0.8 });
  assert.equal(spec.wound, true);
  assert.equal(spec.stringCount, 2);
  assert.ok(spec.inharmonicityB > 0);
  const p8 = spec.partials.find((p) => p.n === 8);
  assert.ok(p8.freq > 8 * spec.freq, "8th partial sharp of harmonic");
  assert.ok(p8.stretchCents > 1);
  assert.ok(spec.tensionN > 100 && spec.tensionN < 2500);
  const treble = daw9.describeString(96, daw9.midiToFreq(96), {});
  assert.equal(treble.stringCount, 3);
  assert.equal(treble.wound, false);
  assert.ok(treble.speakingLengthM < spec.speakingLengthM);
  const total = daw9.totalStringTension((m) => daw9.midiToFreq(m));
  assert.ok(total.stringCount > 220 && total.stringCount < 240);
  assert.ok(total.totalKgForce > 5000);
});

test("hammer velocity brightens spectrum", () => {
  const soft = daw9.describeString(60, 261.63, { velocity01: 0.15 });
  const loud = daw9.describeString(60, 261.63, { velocity01: 0.95 });
  const ratio = (s) => s.partials[7].amplitude / s.partials[0].amplitude;
  assert.ok(ratio(loud) > ratio(soft), `${ratio(loud)} vs ${ratio(soft)}`);
  assert.ok(daw9.hammerContactMs(60, 0.95) < daw9.hammerContactMs(60, 0.1));
  assert.ok(daw9.hammerVelocityMs(1) > daw9.hammerVelocityMs(0.2));
});

test("sympathetic coupling: octave/fifth couple, semitone does not", () => {
  const f = (m) => daw9.midiToFreq(m);
  const octave = daw9.sympatheticCoupling(48, 60, f(48), f(60));
  const fifth = daw9.sympatheticCoupling(48, 55, f(48), f(55));
  const semitone = daw9.sympatheticCoupling(48, 49, f(48), f(49));
  assert.ok(octave > semitone * 3, `${octave} vs ${semitone}`);
  assert.ok(fifth > semitone);
  const targets = daw9.sympatheticTargets(48, f);
  assert.ok(targets.length > 3);
  assert.ok(targets[0].coupling >= targets[targets.length - 1].coupling);
});

test("piano renders audible decaying note, velocity matters", () => {
  const render = (velocity) => {
    const piano = new daw9.Piano({ sampleRate: SR, sympatheticAmount: 0 });
    piano.noteOn(60, velocity);
    return piano.renderBlock(SR);
  };
  const quiet = render(30);
  const loud = render(120);
  assert.ok(daw9.peakOf(loud.left) > daw9.peakOf(quiet.left) * 1.8);
  const head = daw9.rmsOf(loud.left.subarray(0, 2000));
  const tail = daw9.rmsOf(loud.left.subarray(SR - 2000));
  assert.ok(head > tail, "decays over 1s");
  assert.ok(daw9.peakOf(loud.left) < 1.2);
});

test("pedals: sustain holds, sostenuto selective, soft quieter", () => {
  const piano = new daw9.Piano({ sampleRate: SR });
  piano.setPedal("sustain", 1);
  piano.noteOn(60, 90);
  const held = piano.noteOff(60);
  assert.equal(held.damped, false);
  assert.equal(held.reason, "sustain");
  piano.setPedal("sustain", 0);
  const piano2 = new daw9.Piano({ sampleRate: SR });
  piano2.noteOn(60, 90);
  piano2.noteOn(64, 90);
  piano2.setPedal("sostenuto", 1);
  piano2.noteOff(60);
  piano2.noteOff(64);
  assert.equal(piano2.damperLiftedFor(60), true);
  piano2.noteOn(67, 90);
  const released = piano2.noteOff(67);
  assert.equal(released.damped, true);
  const renderSoft = (soft) => {
    const p = new daw9.Piano({ sampleRate: SR, sympatheticAmount: 0, keyNoise: 0 });
    if (soft) p.setPedal("soft", 1);
    p.noteOn(72, 100);
    return daw9.rmsOf(p.renderBlock(6000).left);
  };
  assert.ok(renderSoft(true) < renderSoft(false) * 0.85);
  assert.throws(() => piano.noteOn(10, 80), /88 keys/);
});

test("sympathetic resonance spawns voices only with dampers lifted", () => {
  const withPedal = new daw9.Piano({ sampleRate: SR });
  withPedal.setPedal("sustain", 1);
  withPedal.noteOn(48, 110);
  assert.ok(withPedal.stats.sympatheticSpawned > 3);
  const noPedal = new daw9.Piano({ sampleRate: SR });
  noPedal.noteOn(48, 110);
  assert.ok(noPedal.stats.sympatheticSpawned < withPedal.stats.sympatheticSpawned);
});

test("score compiler: notes, chords, dynamics, tuplets, ornaments, repeats", () => {
  const compiled = daw9.compileScore("mf C4:q E4:e G4:e Cmaj7:h", { bpm: 120 });
  assert.equal(compiled.notes.length, 3 + 4);
  assert.equal(compiled.notes[0].midi, 60);
  assert.ok(Math.abs(compiled.notes[1].start - 0.5) < 1e-9);
  assert.equal(compiled.notes[0].velocity, 80);
  const chord = daw9.compileScore("C4+E4+G4:w", { bpm: 60 });
  assert.equal(chord.notes.length, 3);
  const triplet = daw9.compileScore("(3/1:C4,D4,E4) F4:q", { bpm: 60 });
  assert.equal(triplet.notes.length, 4);
  assert.ok(Math.abs(triplet.totalBeats - 2) < 1e-9);
  const trill = daw9.compileScore("C5:q@trill", { bpm: 60 });
  assert.ok(trill.notes.length >= 4);
  const repeat = daw9.compileScore("|: C4:q D4:q :| E4:q", { bpm: 60 });
  assert.equal(repeat.notes.length, 5);
  const tempo = daw9.compileScore("C4:q tempo=60 D4:q", { bpm: 120 });
  assert.ok(Math.abs(tempo.notes[1].start - 0.5) < 1e-9);
  assert.ok(Math.abs(tempo.durationSec - 1.5) < 1e-9);
  const staccato = daw9.compileScore("staccato C4:q", { bpm: 60 });
  const legato = daw9.compileScore("legato C4:q", { bpm: 60 });
  assert.ok(staccato.notes[0].duration < legato.notes[0].duration * 0.6);
  assert.deepEqual(daw9.chordNotes("Cmaj7", 4), [60, 64, 67, 71]);
  assert.deepEqual(daw9.chordNotes("G7/B", 4), [59, 67, 71, 74, 77]);
  assert.equal(daw9.scaleNotes("C4", "major").length, 8);
});

test("humanization is seeded, bounded and keeps order", () => {
  const compiled = daw9.compileScore("C4:e D4:e E4:e F4:e G4:e A4:e", { bpm: 120 });
  const a = daw9.humanize(compiled.notes, { seed: 7 });
  const b = daw9.humanize(compiled.notes, { seed: 7 });
  assert.deepEqual(a.map((n) => n.start), b.map((n) => n.start));
  for (let i = 0; i < a.length; i++) {
    assert.ok(Math.abs(a[i].start - compiled.notes[i].start) < 0.08);
    assert.ok(a[i].velocity >= 1 && a[i].velocity <= 127);
  }
  const pedals = daw9.addPedaling(compiled.notes, { style: "legato" });
  assert.ok(pedals.length >= 2);
  assert.ok(pedals.every((p) => p.pedal === "sustain"));
});

test("MIDI SMF round trip: notes, pedals, tempo", () => {
  const bytes = daw9.scoreToMidi("pedal C4:q E4:q pedalUp G4:h", { bpm: 100 });
  assert.equal(String.fromCharCode(...bytes.subarray(0, 4)), "MThd");
  const parsed = daw9.parseMidi(bytes);
  assert.equal(parsed.format, 1);
  assert.equal(parsed.ppq, 480);
  assert.equal(parsed.notes.length, 3);
  assert.deepEqual(parsed.notes.map((n) => n.midi), [60, 64, 67]);
  assert.ok(Math.abs(parsed.tempoEvents[0].bpm - 100) < 0.01);
  const pedalEvents = parsed.events.filter((e) => e.type === "pedal");
  assert.equal(pedalEvents.length, 2);
  assert.equal(pedalEvents[0].amount, 1);
  assert.equal(pedalEvents[1].amount, 0);
  assert.ok(Math.abs(parsed.notes[1].start - 0.6) < 0.01);
  assert.deepEqual(daw9.decodeVlq(daw9.encodeVlq(123456), 0).value, 123456);
  assert.throws(() => daw9.parseMidi(new Uint8Array([1, 2, 3])), /MThd/);
});

test("mixer EQ boosts, compressor reduces, limiter ceilings", () => {
  const eq = new daw9.Eq(SR);
  eq.applyPreset([0, 0, 0, 0, 0, 12, 0]);
  const response = eq.responseDb([100, 10000]);
  assert.ok(response[1].db > 6, `high shelf ${response[1].db}`);
  assert.ok(Math.abs(response[0].db) < 2);
  const comp = new daw9.Compressor(SR, { thresholdDb: -20, ratio: 4, attackMs: 1 });
  assert.ok(comp.staticCurveDb(0) < -12);
  assert.equal(comp.staticCurveDb(-40), -40);
  const loud = new Float32Array(SR).fill(0.95);
  const loudR = new Float32Array(SR).fill(0.95);
  const limiter = new daw9.Limiter(SR, { ceilingDb: -1 });
  limiter.processBuffer(loud, loudR);
  assert.ok(daw9.peakOf(loud) <= Math.pow(10, -1 / 20) + 1e-6);
  const mixer = new daw9.Mixer(SR);
  const mixed = mixer.mix({
    piano: { left: new Float32Array(4096).fill(0.4), right: new Float32Array(4096).fill(0.4) },
  });
  assert.ok(daw9.peakOf(mixed.left) > 0);
  assert.ok(daw9.peakOf(mixed.left) <= 0.92);
});

test("generated hall IR + FFT convolution reverb adds tail", () => {
  const ir = daw9.generateImpulseResponse({ hall: "concertHall", sampleRate: SR, seed: 5 });
  assert.ok(ir.left.length > SR);
  assert.ok(ir.reflections.length >= 10);
  assert.ok(daw9.peakOf(ir.left) > 0);
  const earlyEnergy = daw9.rmsOf(ir.left.subarray(0, SR / 2));
  const lateEnergy = daw9.rmsOf(ir.left.subarray(ir.left.length - SR / 2));
  assert.ok(earlyEnergy > lateEnergy, "IR decays");
  const impulse = new Float32Array(64); impulse[0] = 1;
  const kernel = Float32Array.from([0.5, 0.25, 0.125]);
  const conv = daw9.fftConvolve(impulse, kernel);
  assert.ok(Math.abs(conv[0] - 0.5) < 1e-6 && Math.abs(conv[2] - 0.125) < 1e-6);
  const reverb = new daw9.ConvolutionReverb({ sampleRate: SR, hall: "chamberHall", wet: 0.4 });
  const dry = new Float32Array(SR / 2);
  dry[100] = 0.9;
  const wet = reverb.processBuffer(Float32Array.from(dry), Float32Array.from(dry), { tail: true });
  assert.ok(wet.left.length > dry.length);
  assert.ok(daw9.rmsOf(wet.left.subarray(SR / 2)) > 0, "tail beyond dry");
  const report = daw9.hallReport("studio", SR);
  assert.ok(report.rt60MeasuredLeft > 0);
});

test("WAV export/import round trip 16/24/float", () => {
  const left = Float32Array.from({ length: 1000 }, (_, i) => Math.sin(i / 10) * 0.5);
  const right = Float32Array.from(left).map((v) => v * 0.8);
  for (const bitDepth of [16, 24, 32]) {
    const wav = daw9.encodeWav(left, right, { sampleRate: SR, bitDepth });
    const decoded = daw9.decodeWav(wav);
    assert.equal(decoded.sampleRate, SR);
    assert.equal(decoded.channels, 2);
    assert.equal(decoded.bitDepth, bitDepth);
    assert.ok(Math.abs(decoded.left[100] - left[100]) < 0.001);
    assert.ok(Math.abs(decoded.durationSec - 1000 / SR) < 1e-6);
  }
});

test("presets distinct and render pipeline end to end", () => {
  const presets = daw9.listPresets();
  assert.ok(presets.length >= 10);
  assert.notEqual(
    daw9.getPreset("feltPiano").piano.voicing,
    daw9.getPreset("brightPop").piano.voicing,
  );
  assert.throws(() => daw9.getPreset("nope"), /unknown preset/);
  const rendered = daw9.renderScore("mf pedal C4:q E4:q G4:q C5:h pedalUp", {
    bpm: 140, sampleRate: SR, tailSec: 0.6, preset: "dryStudio",
  });
  assert.ok(rendered.peak > 0.05 && rendered.peak <= 0.95);
  assert.ok(rendered.rms > 0.005);
  assert.equal(rendered.pianoStats.notesPlayed, 4);
  const analysis = daw9.analyzeRender(rendered);
  assert.equal(analysis.silent, false);
  assert.ok(analysis.stereoCorrelation > 0.2);
  const { wav } = daw9.renderToWav("C4:q E4:q", {
    bpm: 160, sampleRate: SR, tailSec: 0.3, preset: "dryStudio", bitDepth: 24,
  });
  assert.equal(daw9.wavInfo(wav).bitDepth, 24);
});

test("spectral analysis finds fundamental of rendered A4", () => {
  const piano = new daw9.Piano({ sampleRate: SR, sympatheticAmount: 0, keyNoise: 0, stretch: 0 });
  piano.noteOn(69, 100);
  const { left } = piano.renderBlock(SR / 2);
  const fundamental = daw9.estimateFundamental(left, SR);
  assert.ok(Math.abs(fundamental - 440) < 12, `fundamental ${fundamental}`);
  const centroid = daw9.spectralCentroid(left, SR);
  assert.ok(centroid > 400 && centroid < 6000);
  const profile = daw9.harmonicProfile(left, SR, 440, 6);
  assert.ok(profile[0].magnitude > 0);
  assert.ok(daw9.estimateDecayT60(left, SR) > 0);
});

test("renderMidi imports SMF and renders it", () => {
  const bytes = daw9.scoreToMidi("C4:q E4:q G4:q", { bpm: 180 });
  const rendered = daw9.renderMidi(bytes, { sampleRate: SR, tailSec: 0.4, preset: "dryStudio" });
  assert.equal(rendered.notes.length, 3);
  assert.ok(rendered.peak > 0.03);
});
