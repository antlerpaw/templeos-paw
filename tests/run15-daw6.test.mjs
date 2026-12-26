import test from "node:test";
import assert from "node:assert/strict";
import {
  midiToFreq, freqToMidi, SeededRandom, Biquad, FractionalDelay, panLaw, rms, peak,
  fft, magnitudeSpectrum, peakFrequency, spectralCentroid, autocorrelationPitch, convolveFft, analyzeBuffer,
  INSTRUMENTS, Section, Orchestra, chooseString, isInRange,
  KarplusString, renderPizzicato, renderSpiccato,
  BowedString, bowFrictionCurve, renderBowedNote, vibratoFactor,
  Score, Part, Note, TempoMap, DYNAMICS, chordNotes, scaleNotes,
  ExpressionCurve, humanizeScore, velocityToDynamic,
  encodeVlq, decodeVlq, writeMidi, parseMidi, midiToScore, midiSummary,
  generateImpulseResponse, ConvolutionReverb, SchroederReverb, estimateRt60,
  Mixer, Eq3Band, Compressor, Limiter, encodeWav, decodeWav, stereoPlacement,
  renderVoice, renderScore, renderScoreToWav, estimateRenderCost,
  demoScore, orchestrateMelody, harmonizeChordProgression, createStringScore,
} from "../src/daw6/index.mjs";
const SR = 22050;
test("midi/freq conversions roundtrip", () => {
  assert.ok(Math.abs(midiToFreq(69) - 440) < 1e-9);
  assert.ok(Math.abs(freqToMidi(440) - 69) < 1e-9);
  assert.ok(Math.abs(midiToFreq(60) - 261.6256) < 0.01);
});
test("seeded random is deterministic and gaussian sane", () => {
  const a = new SeededRandom(42);
  const b = new SeededRandom(42);
  assert.equal(a.next(), b.next());
  const rng = new SeededRandom(7);
  let sum = 0;
  for (let i = 0; i < 2000; i++) sum += rng.gaussian(0, 1);
  assert.ok(Math.abs(sum / 2000) < 0.12);
});
test("pan law constant power", () => {
  const center = panLaw(0);
  assert.ok(Math.abs(center.left ** 2 + center.right ** 2 - 1) < 1e-9);
  assert.ok(panLaw(-1).left > 0.99);
  assert.ok(panLaw(1).right > 0.99);
});
test("biquad lowpass attenuates highs, fractional delay interpolates", () => {
  const lp = new Biquad(SR).lowpass(500, 0.707);
  assert.ok(lp.magnitudeAt(100) > lp.magnitudeAt(8000) * 4);
  const delay = new FractionalDelay(100);
  for (let i = 0; i < 10; i++) delay.write(i);
  assert.ok(Math.abs(delay.read(0) - 9) < 1e-6);
  assert.ok(Math.abs(delay.read(0.5) - 8.5) < 1e-6);
});
test("fft of sine peaks at right bin and inverse roundtrips", () => {
  const n = 1024;
  const real = new Float64Array(n);
  const imag = new Float64Array(n);
  for (let i = 0; i < n; i++) real[i] = Math.sin((2 * Math.PI * 32 * i) / n);
  const copy = Float64Array.from(real);
  fft(real, imag, false);
  let best = 0;
  for (let i = 1; i < n / 2; i++) if (Math.hypot(real[i], imag[i]) > Math.hypot(real[best], imag[best])) best = i;
  assert.equal(best, 32);
  fft(real, imag, true);
  for (let i = 0; i < n; i += 97) assert.ok(Math.abs(real[i] - copy[i]) < 1e-9);
});
test("spectrum analysis finds pitch and centroid", () => {
  const buffer = new Float32Array(SR);
  for (let i = 0; i < SR; i++) buffer[i] = 0.6 * Math.sin((2 * Math.PI * 440 * i) / SR) + 0.2 * Math.sin((2 * Math.PI * 880 * i) / SR);
  const peakInfo = peakFrequency(buffer, SR, { fftSize: 4096 });
  assert.ok(Math.abs(peakInfo.frequency - 440) < 8, String(peakInfo.frequency));
  assert.ok(spectralCentroid(buffer, SR, { fftSize: 4096 }) > 440);
  const pitch = autocorrelationPitch(buffer.subarray(0, 8192), SR);
  assert.ok(Math.abs(pitch.frequency - 440) < 12, String(pitch.frequency));
  assert.ok(analyzeBuffer(buffer, SR).rms > 0.3);
  assert.ok(magnitudeSpectrum(buffer, { fftSize: 2048 }).magnitudes.length === 1025);
});
test("fft convolution matches direct expectation", () => {
  const out = convolveFft(new Float32Array([1, 2, 3]), new Float32Array([1, 1]));
  assert.equal(out.length, 4);
  assert.ok(Math.abs(out[1] - 3) < 1e-5);
  assert.ok(Math.abs(out[3] - 3) < 1e-5);
});
test("instruments ranges, open strings, string choice", () => {
  assert.equal(INSTRUMENTS.violin.lowestMidi, 55);
  assert.ok(isInRange("cello", 36));
  assert.ok(!isInRange("violin", 40));
  const choice = chooseString("violin", 69);
  assert.equal(choice.stringName, "A4");
  assert.ok(choice.isOpen);
  assert.equal(chooseString("bass", 43).stringName, "G2");
});
test("section divisi splits players and ensemble gain", () => {
  const section = new Section("violin", { players: 12, divisi: 3, seed: 5 });
  const groups = section.divisiGroups();
  assert.equal(groups.length, 3);
  assert.equal(groups.flat().length, 12);
  assert.ok(section.ensembleGain() < 0.3);
  assert.equal(section.playersForNote(1, 3, 2).length, 2);
  const orchestra = new Orchestra({ layout: "chamber" });
  assert.equal(orchestra.totalPlayers(), 15);
  assert.equal(orchestra.seatingChart().length, 15);
});
test("karplus-strong pluck decays and is pitched", () => {
  const buffer = renderPizzicato({ midi: 69, duration: 1, sampleRate: SR, instrument: "violin", seed: 3 });
  assert.ok(peak(buffer) > 0.05);
  assert.ok(rms(buffer, 0, 2000) > rms(buffer, buffer.length - 2000));
  const pitch = autocorrelationPitch(buffer.subarray(1000, 9000), SR, { minFreq: 200, maxFreq: 900 });
  assert.ok(Math.abs(pitch.frequency - 440) < 25, String(pitch.frequency));
});
test("karplus string class and spiccato shorter/brighter", () => {
  const string = new KarplusString({ sampleRate: SR, frequency: 220, seed: 2 });
  const buffer = string.render(0.4, 0.8);
  assert.ok(rms(buffer) > 0.01);
  const spicc = renderSpiccato({ midi: 76, duration: 0.3, sampleRate: SR });
  assert.ok(peak(spicc) > 0.02);
  assert.ok(rms(spicc, spicc.length - 1000) < rms(spicc, 0, 1000));
});
test("bow friction stick-slip curve shape", () => {
  assert.ok(bowFrictionCurve(0.02, 0.6) > 0);
  assert.ok(bowFrictionCurve(-0.02, 0.6) < 0);
  assert.ok(Math.abs(bowFrictionCurve(0, 0.6)) < 1e-9);
  assert.ok(bowFrictionCurve(0.05, 0.9) > bowFrictionCurve(0.05, 0.2));
});
test("bowed string sustains and vibrato modulates", () => {
  const buffer = renderBowedNote({ midi: 69, duration: 0.8, sampleRate: SR, instrument: "violin", seed: 4 });
  assert.ok(rms(buffer, 4000, 12000) > 0.005, String(rms(buffer, 4000, 12000)));
  assert.ok(peak(buffer) < 1.6);
  assert.equal(vibratoFactor(0, { depthCents: 20 }), 1);
  const factors = [0.5, 0.6, 0.7].map((t) => vibratoFactor(t, { depthCents: 30 }));
  assert.ok(Math.max(...factors) > 1.001 || Math.min(...factors) < 0.999);
  const raw = new BowedString({ sampleRate: SR, frequency: 330, seed: 1 });
  const rawBuffer = raw.render(0.3, { bowVelocity: 0.35, bowPressure: 0.55 });
  assert.ok(rms(rawBuffer) > 0.001);
});
test("bowed articulations: tremolo, harmonic, glissando, sul pont", () => {
  const trem = renderBowedNote({ midi: 72, duration: 0.6, sampleRate: SR, tremoloRate: 11, tremoloDepth: 0.75, seed: 6 });
  assert.ok(rms(trem) > 0.003);
  const harm = renderBowedNote({ midi: 81, duration: 0.6, sampleRate: SR, harmonicPartial: 2, vibrato: false, seed: 6 });
  assert.ok(rms(harm) > 0.001);
  const gliss = renderBowedNote({ midi: 69, endMidi: 76, duration: 0.7, sampleRate: SR, glissando: {}, seed: 6 });
  assert.ok(rms(gliss) > 0.003);
  const pont = renderBowedNote({ midi: 76, duration: 0.5, sampleRate: SR, sulPonticello: true, seed: 6 });
  assert.ok(peak(pont) > 0.01);
});
test("score model: notes, chords, dynamics, tempo, validate", () => {
  const score = createStringScore({ tempo: 60 });
  const violin = score.getPart("Violin I");
  violin.addChord([69, 76], 0, 2, { velocity: 90 });
  violin.addMelody([72, null, 74], { startBeat: 2, durationBeats: 1 });
  assert.equal(violin.notes.length, 4);
  assert.equal(score.durationBeats(), 5);
  assert.ok(Math.abs(score.durationSeconds() - 5) < 1e-9);
  violin.addHairpin(0, 4, "pp", "ff");
  assert.ok(violin.velocityAtBeat(4) > violin.velocityAtBeat(0));
  assert.equal(DYNAMICS.ff, 108);
  const bad = new Part({ instrument: "violin" });
  bad.addNote({ midi: 40, startBeat: 0, durationBeats: 1 });
  assert.equal(bad.validate()[0].type, "outOfRange");
  const tempo = new TempoMap([{ beat: 0, bpm: 60 }, { beat: 4, bpm: 120 }]);
  assert.ok(Math.abs(tempo.beatToSeconds(6) - 5) < 1e-9);
  assert.ok(Math.abs(tempo.secondsToBeat(5) - 6) < 1e-9);
});
test("score transforms: transpose, quantize, swing, legato, slice, json", () => {
  const score = demoScore();
  const before = score.noteCount();
  assert.ok(before > 20);
  const copy = Score.fromJSON(JSON.parse(JSON.stringify(score.toJSON())));
  assert.equal(copy.noteCount(), before);
  copy.transpose(2);
  assert.equal(copy.getPart("Violin I").notes[0].midi, score.getPart("Violin I").notes[0].midi + 2);
  const part = new Part({ instrument: "viola" });
  part.addNote({ midi: 62, startBeat: 0.13, durationBeats: 0.9 });
  part.addNote({ midi: 64, startBeat: 1.02, durationBeats: 0.9 });
  part.quantize(0.25, 1);
  assert.equal(part.notes[0].startBeat, 0.25);
  part.makeLegato(0.05);
  assert.ok(part.notes[0].durationBeats > 0.75);
  assert.ok(score.slice(0, 4).durationBeats() <= 4.2);
  assert.deepEqual(chordNotes(60, "minor7"), [60, 63, 67, 70]);
  assert.equal(scaleNotes(60, "major", 1).length, 8);
  assert.ok(new Note({ midi: 69 }).name === "A4");
});
test("expression curve and humanization are seeded", () => {
  const curve = ExpressionCurve.hairpin(0, 8, "pp", "ff");
  assert.ok(curve.valueAtBeat(8) > curve.valueAtBeat(0));
  assert.ok(curve.velocityAtBeat(4) > DYNAMICS.pp);
  assert.equal(velocityToDynamic(108), "ff");
  const a = humanizeScore(demoScore(), { seed: 99 });
  const b = humanizeScore(demoScore(), { seed: 99 });
  assert.equal(a.parts[0].notes[0].velocity, b.parts[0].notes[0].velocity);
  assert.equal(a.parts[0].notes[0].timingOffsetBeats, b.parts[0].notes[0].timingOffsetBeats);
  const plain = demoScore();
  assert.notEqual(a.parts[0].notes[2].velocity, plain.parts[0].notes[2].velocity);
});
test("midi VLQ roundtrip", () => {
  for (const value of [0, 1, 127, 128, 480, 8192, 100000]) {
    const encoded = encodeVlq(value);
    const decoded = decodeVlq(new Uint8Array(encoded), 0);
    assert.equal(decoded.value, value);
    assert.equal(decoded.nextOffset, encoded.length);
  }
});
test("midi export/import roundtrip preserves notes/articulation/tempo", () => {
  const score = demoScore();
  const bytes = writeMidi(score);
  assert.equal(String.fromCharCode(...bytes.subarray(0, 4)), "MThd");
  const summary = midiSummary(bytes);
  assert.equal(summary.notes, score.noteCount());
  assert.equal(summary.tracks, score.parts.length + 1);
  const parsed = parseMidi(bytes);
  assert.equal(parsed.ticksPerBeat, 480);
  const imported = midiToScore(bytes);
  assert.equal(imported.noteCount(), score.noteCount());
  assert.ok(Math.abs(imported.tempoMap.bpmAtBeat(0) - 88) < 1);
  const articulations = imported.parts.flatMap((part) => part.notes.map((note) => note.articulation));
  assert.ok(articulations.includes("pizzicato"));
  assert.ok(articulations.includes("glissando") || articulations.includes("harmonic"));
});
test("convolution hall IR decays and reverb adds tail", () => {
  const ir = generateImpulseResponse({ sampleRate: SR, duration: 1.2, decay: 2.4, seed: 5 });
  assert.equal(ir.left.length, Math.round(1.2 * SR));
  assert.ok(rms(ir.left, 0, 2000) > rms(ir.left, ir.left.length - 2000));
  assert.ok(estimateRt60(ir.left, SR) > 0.2);
  const dry = new Float32Array(SR / 2);
  dry[100] = 0.9;
  const reverb = new ConvolutionReverb({ sampleRate: SR, preset: "chamber", wet: 0.4 });
  const wet = reverb.processStereo(dry, dry);
  assert.ok(wet.left.length > dry.length);
  assert.ok(rms(wet.left, dry.length, dry.length + 4000) > 0.0001);
});
test("schroeder reverb processes without blowing up", () => {
  const reverb = new SchroederReverb({ sampleRate: SR, wet: 0.3 });
  const input = new Float32Array(8000);
  input[0] = 1;
  const out = reverb.process(input);
  assert.ok(peak(out) <= 1.2);
  assert.ok(rms(out, 2000, 6000) > 0);
});
test("mixer, eq, compressor, limiter, placement", () => {
  const eq = new Eq3Band(SR, { lowDb: 6, highDb: -4 });
  const input = new Float32Array(4000).map((_, i) => Math.sin((2 * Math.PI * 220 * i) / SR) * 0.5);
  assert.ok(rms(eq.processBlock(input)) > 0.1);
  const comp = new Compressor({ sampleRate: SR, thresholdDb: -20, ratio: 4 });
  const loud = new Float32Array(8000).fill(0.9);
  const compressed = comp.processStereo(loud, loud);
  assert.ok(peak(compressed.left) < 0.9);
  const limiter = new Limiter({ ceilingDb: -1 });
  const limited = limiter.processStereo(new Float32Array([2, -2, 0.5]), new Float32Array([2, 2, 0.5]));
  assert.ok(peak(limited.left) <= Math.pow(10, -1 / 20) + 1e-6);
  const placement = stereoPlacement({ pan: -0.5, depth: 0.8, sampleRate: SR });
  assert.ok(placement.panLeft > placement.panRight);
  assert.ok(placement.reverbSend > 0.4);
  const mixer = new Mixer({ sampleRate: SR });
  const channel = mixer.addChannel({ name: "Vn", pan: -0.4 });
  const mixed = mixer.mix([{ buffer: input, channel }]);
  assert.ok(peak(mixed.left) > peak(mixed.right));
  assert.equal(mixer.meters()[0].name, "Vn");
});
test("wav encode/decode 16/24/float roundtrip", () => {
  const left = new Float32Array([0, 0.5, -0.5, 0.25]);
  const right = new Float32Array([0.1, -0.2, 0.3, -0.4]);
  for (const bitDepth of [16, 24, 32]) {
    const wav = encodeWav({ left, right, sampleRate: SR, bitDepth });
    assert.equal(String.fromCharCode(...wav.subarray(0, 4)), "RIFF");
    const decoded = decodeWav(wav);
    assert.equal(decoded.sampleRate, SR);
    assert.equal(decoded.left.length, 4);
    assert.ok(Math.abs(decoded.left[1] - 0.5) < 0.001);
    assert.ok(Math.abs(decoded.right[2] - 0.3) < 0.001);
  }
});
test("renderVoice dispatches articulations", () => {
  for (const articulation of ["arco", "legato", "staccato", "spiccato", "pizzicato", "tremolo", "harmonic", "marcato"]) {
    const buffer = renderVoice(new Note({ midi: 69, durationBeats: 1, velocity: 92, articulation }), {
      instrument: "violin", durationSeconds: 0.45, sampleRate: SR, seed: 8,
    });
    assert.ok(buffer.length > 1000, articulation);
    assert.ok(rms(buffer) > 0.0008, `${articulation} rms ${rms(buffer)}`);
    assert.ok(peak(buffer) < 2, articulation);
  }
});
test("offline renderScore ensemble stereo + hall + wav", () => {
  const score = new Score({ title: "mini", tempo: 120 });
  const violin = score.addPart({ instrument: "violin", name: "Violin I" });
  violin.addMelody([69, 72, 76], { durationBeats: 0.5, velocity: 90, articulation: "legato" });
  const cello = score.addPart({ instrument: "cello", name: "Cello", channel: 1 });
  cello.addNote({ midi: 45, startBeat: 0, durationBeats: 1.5, velocity: 88, articulation: "arco" });
  const rendered = renderScore(score, { sampleRate: SR, maxPlayersPerNote: 3, hall: "chamber", layout: "chamber" });
  assert.ok(rendered.durationSeconds > 1.5);
  assert.ok(rms(rendered.left) > 0.002);
  assert.ok(peak(rendered.left) <= 0.95);
  assert.ok(rendered.partRenders.reduce((sum, part) => sum + part.voicesRendered, 0) >= 12);
  const { wav } = renderScoreToWav(score, { sampleRate: SR, maxPlayersPerNote: 2, hall: "studio", layout: "solo" });
  assert.equal(decodeWav(wav).sampleRate, SR);
  assert.ok(estimateRenderCost(score).voices > 0);
});
test("arrangement helpers orchestrate and harmonize in range", () => {
  const melody = [69, 72, 74, 76].map((midi, i) => ({ midi, startBeat: i, durationBeats: 1 }));
  const score = orchestrateMelody(melody, { harmony: "thirds", bassPattern: "pizzicato" });
  assert.equal(score.parts.length, 5);
  assert.equal(score.validate().length, 0);
  const progression = harmonizeChordProgression(
    [{ root: 57, quality: "minor" }, { root: 53, quality: "major" }, { root: 55, quality: "dominant7" }],
    { style: "arpeggiated", beatsPerChord: 2 },
  );
  assert.ok(progression.noteCount() > 12);
  assert.equal(progression.validate().length, 0);
  const tremoloBed = harmonizeChordProgression([{ root: 48, quality: "major" }], { style: "tremoloBed" });
  assert.ok(tremoloBed.parts[0].notes[0].articulation === "tremolo");
});
test("demo score renders end to end quietly enough", () => {
  const score = demoScore();
  assert.equal(score.validate().length, 0);
  const rendered = renderScore(score.slice(0, 4), { sampleRate: SR, maxPlayersPerNote: 2, hall: "studio", layout: "chamber" });
  assert.ok(rms(rendered.left) > 0.001);
  assert.ok(Number.isFinite(rendered.analysis.left.spectralCentroid));
});
