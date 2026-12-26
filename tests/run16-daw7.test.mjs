import assert from "node:assert/strict";
import test from "node:test";
import * as daw7 from "../src/daw7/index.mjs";
const SR = 16000;
function approx(actual, expected, tolerance, message) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${message || "approx"}: ${actual} vs ${expected}`);
}
test("pitch conversion round trip", () => {
  approx(daw7.midiToFreq(69), 440, 1e-9);
  approx(daw7.freqToMidi(440), 69, 1e-9);
  assert.equal(daw7.midiToName(70, true), "Bb4");
  assert.equal(daw7.nameToMidi("Bb3"), 58);
  assert.equal(daw7.nameToMidi("F#4"), 66);
  approx(daw7.centsBetween(440, 880), 1200, 1e-6);
});
test("valve combinations and intonation", () => {
  assert.deepEqual(daw7.valveCombination(0), []);
  assert.deepEqual(daw7.valveCombination(2), [1]);
  assert.deepEqual(daw7.valveCombination(3), [3]);
  assert.deepEqual(daw7.valveCombination(6), [1, 2, 3]);
  assert.equal(daw7.valveCombination(7), null);
  assert.ok(daw7.valveIntonationErrorCents([1, 2, 3]) > 20);
  assert.equal(daw7.valveIntonationErrorCents([2]), 0);
});
test("harmonic series with cents deviations", () => {
  const series = daw7.harmonicSeries(daw7.midiToFreq(46), 8);
  assert.equal(series.length, 8);
  approx(series[1].freq, daw7.midiToFreq(46) * 2, 0.01);
  assert.ok(Math.abs(series[6].centsDeviation) > 20);
  const near = daw7.nearestHarmonic(100, 305);
  assert.equal(near.partial, 3);
});
test("brass fingering and trombone slide positions", () => {
  const fingering = daw7.fingeringFor("trumpet", 58);
  assert.ok(Array.isArray(fingering.valves));
  assert.ok(fingering.partial >= 2);
  const slide = daw7.fingeringFor("trombone", 58);
  assert.equal(slide.mechanism, "slide");
  assert.ok(slide.position >= 1 && slide.position <= 7);
  assert.ok(daw7.slideExtensionM(6) > daw7.slideExtensionM(1));
});
test("scales chords and voicings", () => {
  assert.deepEqual(daw7.scaleNotes(60, "major", 1), [60, 62, 64, 65, 67, 69, 71, 72]);
  assert.equal(daw7.snapToScale(61, 60, "major"), 60);
  assert.deepEqual(daw7.chordNotes(58, "maj"), [58, 62, 65]);
  assert.deepEqual(daw7.chordNotes(58, "maj", 1), [62, 65, 70]);
  assert.equal(daw7.closeVoicing(58, "maj7", 4).length, 4);
  assert.ok(daw7.voiceLeadingCost([60, 64, 67], [62, 65, 69]) > 0);
});
test("dynamics and rhythm helpers", () => {
  assert.ok(daw7.dynamicVelocity("ff") > daw7.dynamicVelocity("p"));
  approx(daw7.noteValueBeats("quarter", 1), 1.5, 1e-9);
  approx(daw7.tupletBeats("eighth", 3, 2), 1 / 3, 1e-9);
  approx(daw7.beatsToSeconds(4, 120), 2, 1e-9);
  assert.ok(daw7.hairpinGain("p", "f", 1) > daw7.hairpinGain("p", "f", 0));
});
test("transposing instruments", () => {
  assert.equal(daw7.soundingMidi("trumpet", 72), 70);
  assert.equal(daw7.soundingMidi("horn", 72), 65);
  assert.equal(daw7.writtenMidi("horn", 65), 72);
  assert.equal(daw7.soundingMidi("trombone", 58), 58);
  assert.ok(daw7.inSoundingRange("tuba", 46));
  assert.ok(daw7.rangeWarning("tuba", 90));
  assert.equal(daw7.listInstruments("trumpet").length, 4);
});
test("delay line fractional read", () => {
  const line = new daw7.DelayLine(64);
  for (let i = 0; i < 10; i++) line.write(i);
  approx(line.read(0), 9, 1e-6);
  approx(line.read(1), 8, 1e-6);
  approx(line.read(2.5), 6.5, 1e-6);
  line.clear();
  assert.equal(line.energy(), 0);
});
test("biquad lowpass attenuates high frequencies", () => {
  const sr = SR;
  const input = new Float32Array(sr / 2);
  for (let i = 0; i < input.length; i++) input[i] = Math.sin((2 * Math.PI * 6000 * i) / sr);
  const filtered = daw7.processBuffer(new daw7.Biquad().lowpass(400, 0.7, sr), input);
  assert.ok(daw7.rms(filtered.slice(2000)) < daw7.rms(input.slice(2000)) * 0.2);
});
test("trumpet note renders at correct pitch with harmonics", () => {
  const trumpet = daw7.createInstrument("trumpet", { sampleRate: SR });
  const buffer = trumpet.renderNote(70, { duration: 0.6, velocity: 100, vibratoDepthCents: 0 });
  assert.equal(buffer.length, Math.round(0.6 * SR));
  assert.ok(daw7.rms(buffer) > 0.05);
  assert.ok(daw7.peakAmplitude(buffer) <= 1);
  const pitch = daw7.estimatePitch(buffer.slice(3000, 9000), SR, { minFreq: 150, maxFreq: 1200 });
  approx(pitch.freq, daw7.midiToFreq(70), daw7.midiToFreq(70) * 0.03, "trumpet pitch");
  const harmonics = daw7.harmonicAnalysis(buffer.slice(3000), SR, daw7.midiToFreq(70), { harmonics: 6 });
  assert.ok(harmonics[0].magnitude > harmonics[1].magnitude);
  assert.ok(harmonics[1].relative > 0.05);
});
test("tuba and horn render lower and darker than trumpet", () => {
  const tuba = daw7.createInstrument("tuba", { sampleRate: SR }).renderNote(46, { duration: 0.6, velocity: 100 });
  const trumpet = daw7.createInstrument("trumpet", { sampleRate: SR }).renderNote(70, { duration: 0.6, velocity: 100 });
  const tubaPitch = daw7.estimatePitch(tuba.slice(3000, 10000), SR, { minFreq: 40, maxFreq: 400 });
  approx(tubaPitch.freq, daw7.midiToFreq(46), daw7.midiToFreq(46) * 0.04, "tuba pitch");
  assert.ok(daw7.spectralCentroid(tuba.slice(3000), SR) < daw7.spectralCentroid(trumpet.slice(3000), SR));
});
test("velocity changes loudness and brightness", () => {
  const soft = daw7.createInstrument("trumpet", { sampleRate: SR }).renderNote(65, { duration: 0.4, velocity: 40 });
  const loud = daw7.createInstrument("trumpet", { sampleRate: SR }).renderNote(65, { duration: 0.4, velocity: 120 });
  assert.ok(daw7.rms(loud) > daw7.rms(soft) * 1.5);
  assert.ok(daw7.spectralCentroid(loud.slice(2000), SR) >= daw7.spectralCentroid(soft.slice(2000), SR) * 0.9);
});
test("mutes change timbre and level", () => {
  const open = daw7.createInstrument("trumpet", { sampleRate: SR }).renderNote(65, { duration: 0.45, velocity: 100 });
  const cup = daw7.createInstrument("trumpet", { sampleRate: SR }).renderNote(65, { duration: 0.45, velocity: 100, mute: "cup" });
  const harmon = daw7.createInstrument("trumpet", { sampleRate: SR }).renderNote(65, { duration: 0.45, velocity: 100, mute: "harmon" });
  assert.ok(daw7.rms(cup) < daw7.rms(open));
  assert.ok(daw7.spectralCentroid(cup.slice(2000), SR) < daw7.spectralCentroid(open.slice(2000), SR));
  assert.ok(daw7.rms(harmon) > 0.01);
  assert.ok(daw7.supportsMute("trumpet", "harmon"));
  assert.equal(daw7.effectiveMute("tuba", "harmon"), "straight");
});
test("articulations shape envelope and duration", () => {
  assert.ok(daw7.articulationDuration(1, "staccato") < daw7.articulationDuration(1, "legato"));
  const staccato = daw7.createInstrument("trombone", { sampleRate: SR }).renderNote(58, {
    duration: 0.8, velocity: 100, articulation: "staccato",
  });
  const tenuto = daw7.createInstrument("trombone", { sampleRate: SR }).renderNote(58, {
    duration: 0.8, velocity: 100, articulation: "tenuto",
  });
  assert.ok(daw7.rms(staccato.slice(Math.round(0.55 * SR))) < daw7.rms(tenuto.slice(Math.round(0.55 * SR))));
  assert.ok(daw7.envelopeAt(0.02, 1, "sforzando", 110) > daw7.envelopeAt(0.3, 1, "sforzando", 110));
});
test("growl and flutter modulate the sound", () => {
  const plain = daw7.createInstrument("trombone", { sampleRate: SR }).renderNote(53, { duration: 0.5, velocity: 105 });
  const growl = daw7.createInstrument("trombone", { sampleRate: SR }).renderNote(53, { duration: 0.5, velocity: 105, growl: 0.9 });
  const flutter = daw7.createInstrument("trombone", { sampleRate: SR }).renderNote(53, { duration: 0.5, velocity: 105, flutter: 1 });
  assert.ok(daw7.rms(growl) > 0.02);
  let diff = 0;
  for (let i = 0; i < plain.length; i++) diff += Math.abs(plain[i] - flutter[i]);
  assert.ok(diff / plain.length > 0.005);
});
test("glissando sweeps pitch upward", () => {
  const buffer = daw7.createInstrument("trombone", { sampleRate: SR }).renderNote(65, {
    duration: 0.9, velocity: 100, fromMidi: 53, glissandoSec: 0.8, vibratoDepthCents: 0,
  });
  const early = daw7.estimatePitch(buffer.slice(800, 3800), SR, { minFreq: 80, maxFreq: 800 });
  const late = daw7.estimatePitch(buffer.slice(11000, 14000), SR, { minFreq: 80, maxFreq: 800 });
  assert.ok(late.freq > early.freq * 1.25, `${early.freq} -> ${late.freq}`);
});
test("legato phrase renders sequential notes", () => {
  const horn = daw7.createInstrument("horn", { sampleRate: SR });
  const buffer = horn.renderPhrase([
    { midi: 53, duration: 0.3, velocity: 90 },
    { midi: 57, duration: 0.3, velocity: 90 },
    { midi: 60, duration: 0.4, velocity: 95 },
  ]);
  assert.ok(buffer.length > SR * 0.9);
  assert.ok(daw7.rms(buffer) > 0.03);
});
test("divisi assignment splits chords and unison doubles", () => {
  const chord = [
    { midi: 70, start: 0, duration: 1 },
    { midi: 65, start: 0, duration: 1 },
    { midi: 62, start: 0, duration: 1 },
  ];
  const split = daw7.assignDivisi(chord, 6, "split");
  assert.equal(split.length, 6);
  assert.equal(split[0][0].midi, 70);
  assert.equal(split[5][0].midi, 62);
  const unison = daw7.assignDivisi(chord, 4, "unison");
  assert.equal(unison[3].length, 3);
  const octaves = daw7.assignDivisi([{ midi: 60, start: 0, duration: 1 }], 3, "octaves");
  assert.equal(octaves[1][0].midi, 48);
});
test("humanization is seeded and bounded", () => {
  const events = [{ midi: 60, start: 1, duration: 1, velocity: 90 }];
  const a = daw7.humanizeEvents(events, { seed: 5 });
  const b = daw7.humanizeEvents(events, { seed: 5 });
  assert.deepEqual(a, b);
  assert.ok(Math.abs(a[0].start - 1) < 0.08);
  assert.ok(a[0].velocity >= 1 && a[0].velocity <= 127);
});
test("staggered breathing splits long notes per player", () => {
  const parts = daw7.staggerBreathing([{ midi: 60, start: 0, duration: 20, velocity: 90 }], 4, {
    phraseLimitSec: 8,
  });
  assert.equal(parts.length, 4);
  for (const part of parts) assert.ok(part.length >= 2);
  const breathStarts = parts.map((part) => part[1].start);
  assert.ok(new Set(breathStarts.map((x) => x.toFixed(2))).size > 1);
});
test("section renders stereo chord with spread", () => {
  const section = daw7.createSection("trumpet", { players: 4, sampleRate: SR, seed: 11 });
  const rendered = section.renderChord([62, 65, 70], { duration: 0.5, velocity: 95 });
  assert.ok(rendered.left.length > SR * 0.5);
  assert.ok(daw7.rms(rendered.left) > 0.02);
  assert.ok(daw7.rms(rendered.right) > 0.02);
  let diff = 0;
  for (let i = 0; i < rendered.left.length; i++) diff += Math.abs(rendered.left[i] - rendered.right[i]);
  assert.ok(diff > 0);
  const width = daw7.chorusWidthEstimate(section);
  assert.equal(width.players, 4);
});
test("tempo map with ritardando", () => {
  const map = new daw7.TempoMap(120);
  map.setTempo(4, 60);
  approx(map.beatToSeconds(4), 2, 1e-9);
  approx(map.beatToSeconds(6), 4, 1e-9);
  approx(map.secondsToBeat(4), 6, 1e-9);
  assert.equal(map.bpmAt(5), 60);
});
test("score compile applies transposition dynamics and hairpins", () => {
  const score = daw7.createScore({ bpm: 120 });
  const trumpets = score.addPart("trumpet", { label: "Trumpets", players: 2 });
  trumpets.setDynamic(0, "p");
  trumpets.addHairpin(0, 4, "p", "ff");
  trumpets.addNote({ written: 72, beat: 0, beats: 1 });
  trumpets.addNote({ written: 74, beat: 4, beats: 2, articulation: "accent" });
  const events = score.compile();
  assert.equal(events[0].midi, 70);
  approx(events[0].duration, 0.5, 1e-9);
  assert.ok(events[1].velocity > events[0].velocity + 20);
  assert.equal(score.measureOfBeat(5), 2);
});
test("score ties repeats and validation", () => {
  const score = daw7.createScore({ bpm: 120 });
  const tubas = score.addPart("tuba", { label: "Tubas", players: 1 });
  tubas.addNote({ midi: 46, beat: 0, beats: 2 });
  tubas.addNote({ midi: 46, beat: 2, beats: 2, tieFromPrev: true });
  tubas.addNote({ midi: 95, beat: 4, beats: 1 });
  const events = score.compile();
  assert.equal(events.length, 2);
  approx(events[0].duration, 2, 1e-9);
  const validation = score.validate();
  assert.ok(validation.warnings.some((w) => w.message.includes("above range")));
  const fanfare = daw7.createFanfare();
  fanfare.addRepeat(0, 4, 2);
  assert.ok(fanfare.compile().length > fanfare.compile({ expandRepeats: false }).length);
});
test("score JSON round trip", () => {
  const score = daw7.createFanfare({ bpm: 100 });
  const restored = daw7.Score.fromJSON(JSON.parse(JSON.stringify(score.toJSON())));
  assert.equal(restored.title, score.title);
  assert.equal(restored.compile().length, score.compile().length);
  assert.equal(restored.parts.length, 4);
});
test("MIDI varlen and score export/import round trip", () => {
  assert.deepEqual(daw7.encodeVarLen(0), [0]);
  assert.deepEqual(daw7.encodeVarLen(128), [0x81, 0x00]);
  assert.equal(daw7.decodeVarLen(new Uint8Array([0x81, 0x00]), 0).value, 128);
  const score = daw7.createFanfare({ bpm: 112 });
  const bytes = daw7.scoreToMidi(score);
  assert.equal(String.fromCharCode(...bytes.slice(0, 4)), "MThd");
  const parsed = daw7.parseMidi(bytes);
  const summary = daw7.midiFileSummary(bytes);
  assert.equal(summary.noteCount, score.compile().length);
  assert.equal(parsed.tracks.length, 5);
  approx(parsed.tempoPoints[0].bpm, 112, 0.01);
  const events = daw7.midiToEvents(parsed);
  assert.equal(events.length, summary.noteCount);
  assert.ok(events[0].duration > 0);
  const parts = daw7.importMidiToScoreParts(parsed);
  assert.equal(parts.length, 4);
});
test("FFT finds sine peak and convolution matches direct", () => {
  const sr = SR;
  const sine = new Float32Array(4096);
  for (let i = 0; i < sine.length; i++) sine[i] = Math.sin((2 * Math.PI * 440 * i) / sr);
  const peaks = daw7.spectralPeaks(sine, sr, { maxPeaks: 3 });
  approx(peaks[0].freq, 440, 8);
  const a = new Float32Array([1, 2, 3]);
  const b = new Float32Array([0.5, 0.25]);
  const direct = daw7.convolveDirect(a, b);
  const viaFft = daw7.convolveFFT(a, b);
  for (let i = 0; i < direct.length; i++) approx(viaFft[i], direct[i], 1e-5);
});
test("hall impulse and convolution reverb add tail", () => {
  const impulse = daw7.generateHallIR(SR, { seconds: 0.8, seed: 3 });
  assert.ok(daw7.rms(impulse.left.slice(SR / 2)) > 0);
  assert.ok(daw7.rms(impulse.left.slice(0, 100)) < daw7.rms(impulse.left.slice(1000, 4000)));
  const dry = new Float32Array(SR / 4);
  dry[100] = 1;
  const wet = daw7.convolutionReverb(dry, dry, impulse, { wet: 0.5, dry: 1 });
  assert.ok(wet.left.length > dry.length);
  assert.ok(daw7.rms(wet.left.slice(dry.length)) > 0.001);
});
test("mixer channels mute solo and master limiting", () => {
  const mixer = new daw7.Mixer({ sampleRate: SR, hallSeconds: 0.5, hallWet: 0.2 });
  mixer.addChannel("Trumpets", { gainDb: 0 });
  mixer.addChannel("Tubas", { gainDb: 0 });
  const tone = new Float32Array(SR / 4).fill(0.2);
  const buffers = {
    Trumpets: { left: tone, right: tone },
    Tubas: { left: tone, right: tone },
  };
  const mixed = mixer.mix(buffers, { hall: false });
  assert.ok(daw7.peakAmplitude(mixed.left) <= 0.97);
  mixer.setMute("Tubas", true);
  assert.equal(mixer.audible("Tubas"), false);
  mixer.setSolo("Trumpets", true);
  assert.equal(mixer.audible("Trumpets"), true);
  const levels = daw7.meterLevels(mixed.left, mixed.right);
  assert.equal(levels.clipped, false);
});
test("compressor reduces loud peaks relative to quiet", () => {
  const compressor = new daw7.Compressor({ sampleRate: SR, thresholdDb: -20, ratio: 4, makeupDb: 0 });
  assert.ok(compressor.gainForLevel(0) < compressor.gainForLevel(-30));
  const loud = new Float32Array(SR / 2).fill(0.9);
  const out = compressor.processStereo(loud, loud);
  assert.ok(Math.abs(out.left[out.left.length - 1]) < 0.9);
});
test("WAV encode/decode round trip 16 and 24 bit", () => {
  const left = new Float32Array([0, 0.5, -0.5, 0.25]);
  const right = new Float32Array([0.1, -0.2, 0.3, -0.4]);
  for (const bitDepth of [16, 24, 32]) {
    const wav = daw7.encodeWav([left, right], SR, { bitDepth });
    const decoded = daw7.decodeWav(wav);
    assert.equal(decoded.channels.length, 2);
    assert.equal(decoded.sampleRate, SR);
    approx(decoded.channels[0][1], 0.5, 0.001);
    approx(decoded.channels[1][2], 0.3, 0.001);
  }
});
test("full fanfare render to wav and midi bundle", () => {
  const bundle = daw7.renderFanfare({ sampleRate: 8000, bpm: 160, hallSeconds: 0.5, hallWet: 0.18 });
  assert.ok(bundle.duration > 2);
  assert.equal(String.fromCharCode(...bundle.wav.slice(0, 4)), "RIFF");
  assert.equal(String.fromCharCode(...bundle.midi.slice(0, 4)), "MThd");
  assert.equal(bundle.sections.length, 4);
  assert.equal(bundle.validation.valid, true);
  assert.ok(bundle.levels.peak > 0.05);
  assert.ok(bundle.levels.peak <= 1);
});
test("timbre description of rendered trombone", () => {
  const buffer = daw7.createInstrument("trombone", { sampleRate: SR }).renderNote(58, {
    duration: 0.6, velocity: 100, vibratoDepthCents: 0,
  });
  const description = daw7.describeTimbre(buffer.slice(3000), SR, daw7.midiToFreq(58));
  assert.ok(description.rms > 0.03);
  assert.ok(description.centroidHz > daw7.midiToFreq(58));
  assert.ok(description.harmonics.length >= 8);
  assert.ok(description.thd > 0);
});
test("pan law and stereo width", () => {
  const center = daw7.equalPowerPan(0);
  approx(center.left, center.right, 1e-9);
  const left = daw7.equalPowerPan(-1);
  approx(left.left, 1, 1e-9);
  approx(left.right, 0, 1e-9);
  const mono = daw7.panMonoToStereo(new Float32Array([1, 1]), -1);
  approx(mono.right[0], 0, 1e-9);
  const wide = daw7.stereoWidth(new Float32Array([1]), new Float32Array([0]), 0);
  approx(wide.left[0], wide.right[0], 1e-9);
});
test("breath marks and air requirement scale with instrument", () => {
  assert.ok(daw7.airRequirement("tuba", 41, 110) > daw7.airRequirement("trumpet", 70, 80));
  const notes = Array.from({ length: 12 }, (_, i) => ({ midi: 65, duration: 2, velocity: 100, start: i * 2 }));
  const marks = daw7.breathMarks(notes, "horn");
  assert.ok(marks.length >= 1);
});
