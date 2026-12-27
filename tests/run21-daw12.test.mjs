import test from 'node:test';
import assert from 'node:assert/strict';
import * as daw from '../src/daw12/index.mjs';
const SR = 22050;
function sine(freq, seconds, amp = 0.5, sr = SR) {
  const out = new Float32Array(Math.round(seconds * sr));
  for (let i = 0; i < out.length; i++) out[i] = amp * Math.sin((2 * Math.PI * freq * i) / sr);
  return out;
}
test('dsp conversions and fft', () => {
  assert.equal(daw.midiToFreq(69), 440);
  assert.ok(Math.abs(daw.freqToMidi(440) - 69) < 1e-9);
  assert.ok(Math.abs(daw.dbToLin(-6) - 0.501) < 0.01);
  const mags = daw.rfftMagnitude(sine(440, 0.25), 'hann');
  let best = 0;
  for (let i = 1; i < mags.length; i++) if (mags[i] > mags[best]) best = i;
  const fftSize = (mags.length - 1) * 2;
  assert.ok(Math.abs((best * SR) / fftSize - 440) < 12);
  const conv = daw.convolveFft(new Float32Array([1, 2, 3]), new Float32Array([1, 1]));
  assert.deepEqual([...conv], [1, 3, 5, 3]);
  assert.deepEqual([...daw.convolveDirect(new Float32Array([1, 2]), new Float32Array([3]))], [3, 6]);
});
test('biquad lowpass attenuates highs', () => {
  const lp = daw.Biquad.lowpass(SR, 500, 0.7071);
  assert.ok(lp.magnitudeAt(100) > 0.9);
  assert.ok(lp.magnitudeAt(8000) < 0.05);
  const out = lp.processBlock(sine(100, 0.2));
  assert.ok(daw.rms(out.slice(2000)) > 0.25);
});
test('karplus pluck pitch and decay', () => {
  const ks = new daw.KarplusStrong({ sampleRate: SR, frequency: 440, seed: 5 });
  ks.excitePluck(0.9, 0.18, 0.6);
  const buf = ks.render(0.8);
  const early = daw.rms(buf.slice(500, 4000));
  const late = daw.rms(buf.slice(14000, 17500));
  assert.ok(early > 0.03, `early ${early}`);
  assert.ok(late < early, `late ${late} early ${early}`);
  const pitch = daw.estimatePitch(buf.slice(1000, 10000), SR);
  assert.ok(Math.abs(pitch.frequency - 440) / 440 < 0.04, `pitch ${pitch.frequency}`);
  assert.ok(Math.abs(daw.mean(buf.slice(2000))) < 0.02);
});
test('karplus bow sustains without dc lock', () => {
  const ks = new daw.KarplusStrong({ sampleRate: SR, frequency: 440, seed: 6 });
  ks.startBow(0.55, 0.58, 0.13);
  const buf = ks.render(1);
  const seg = buf.slice(12000, 20000);
  assert.ok(daw.rms(seg) > 0.02, `rms ${daw.rms(seg)}`);
  assert.ok(Math.abs(daw.mean(seg)) < 0.02);
  const pitch = daw.estimatePitch(seg, SR);
  assert.ok(Math.abs(pitch.frequency - 440) / 440 < 0.05, `pitch ${pitch.frequency}`);
});
test('waveguide pluck and bow', () => {
  const wg = new daw.WaveguideString({ sampleRate: SR, frequency: 440, seed: 7 });
  wg.pluck(0.9, 0.2);
  const plucked = wg.processBlock(SR / 2);
  assert.ok(daw.rms(plucked.slice(1000, 6000)) > 0.01);
  const pitch = daw.estimatePitch(plucked.slice(1000, 9000), SR);
  assert.ok(Math.abs(pitch.frequency - 440) / 440 < 0.05, `pitch ${pitch.frequency}`);
  const wg2 = new daw.WaveguideString({ sampleRate: SR, frequency: 330, seed: 8 });
  wg2.startBow(0.55, 0.58);
  const bowed = wg2.processBlock(SR);
  assert.ok(daw.rms(bowed.slice(14000, 21000)) > 0.008);
});
test('physical string articulations render', () => {
  const engine = new daw.StringsEngine({ sampleRate: SR, hall: false });
  for (const articulation of ['legato', 'pizzicato', 'spiccato', 'tremolo', 'sulPonticello', 'sulTasto', 'colLegno', 'harmonics']) {
    const rendered = engine.renderNote({ midi: 69, durationSeconds: 0.45, articulation });
    assert.ok(daw.rms(rendered.left) > 0.003, articulation);
    assert.ok(daw.peak(rendered.left) <= 1.001, articulation);
  }
  for (const model of ['karplus', 'waveguide']) {
    const rendered = engine.renderNote({ midi: 62, durationSeconds: 0.5, model });
    assert.ok(daw.rms(rendered.left.slice(6000)) > 0.002, model);
  }
});
test('sections divisi dynamics articulations', () => {
  const orchestra = daw.createOrchestra();
  assert.equal(orchestra.violin1.playerCount, 14);
  assert.equal(orchestra.bass.instrument.lowMidi, 28);
  const groups = orchestra.violin1.assignDivisi(2);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].length + groups[1].length, 14);
  assert.ok(daw.getDynamic('ff').velocity > daw.getDynamic('pp').velocity);
  const hairpin = new daw.Hairpin('pp', 'ff', 0, 8);
  assert.ok(hairpin.valueAtBeat(8).velocity > hairpin.valueAtBeat(0).velocity);
  assert.ok(hairpin.crescendo);
  assert.equal(daw.getArticulation('pizzicato').plucked, true);
  assert.ok(daw.isInRange('cello', 36));
  assert.equal(daw.isInRange('cello', 30), false);
  assert.equal(daw.stringForNote('violin', 69).openMidi, 69);
  const env = daw.articulationEnvelope('tremolo', 0.5, SR);
  assert.equal(env.length, Math.round(0.5 * SR));
  assert.ok(Math.max(...env) <= 1);
});
test('score compiler tempo dynamics ornaments ties', () => {
  const score = new daw.Score({ title: 'Test', bpm: 120 });
  score.addTrack('violin1', 'violin', 0);
  score.addTrack('cello', 'cello', 1);
  score.tempoMap.setTempo(4, 60);
  score.addHairpin('pp', 'ff', 0, 4, 'violin1');
  score.addNote({ track: 'violin1', instrument: 'violin', midi: 'A4', startBeat: 0, durationBeats: 1, dynamic: 'pp' });
  score.addNote({ track: 'violin1', instrument: 'violin', midi: 72, startBeat: 1, durationBeats: 1, articulation: 'staccato' });
  score.addNote({ track: 'violin1', instrument: 'violin', midi: 76, startBeat: 2, durationBeats: 1, ornament: 'trill' });
  score.addNote({ track: 'cello', instrument: 'cello', midi: 48, startBeat: 0, durationBeats: 2, tieToNext: true });
  score.addNote({ track: 'cello', instrument: 'cello', midi: 48, startBeat: 2, durationBeats: 2, tieFromPrevious: true });
  const compiled = score.compile();
  assert.ok(compiled.events.length > 5);
  const cello = compiled.events.find((e) => e.track === 'cello');
  assert.equal(cello.durationBeats, 4);
  assert.ok(Math.abs(score.tempoMap.beatToSeconds(4) - 2) < 1e-9);
  assert.ok(Math.abs(score.tempoMap.beatToSeconds(6) - 4) < 1e-9);
  assert.ok(Math.abs(score.tempoMap.secondsToBeat(4) - 6) < 1e-9);
  const staccato = compiled.events.find((e) => e.articulation === 'staccato');
  assert.ok(staccato.durationSeconds < staccato.fullDurationSeconds);
  assert.equal(score.validate().valid, true);
  const roundTrip = daw.Score.fromJSON(JSON.parse(JSON.stringify(score.toJSON())));
  assert.equal(roundTrip.notes.length, score.notes.length);
});
test('score text parser chords rests dynamics', () => {
  const score = daw.parseScoreText('@detache mf A4:q C5:e R:e E5+G5:h | pp A4:w', { bpm: 100 });
  const compiled = score.compile();
  assert.equal(compiled.events.length, 5);
  const chord = compiled.events.filter((e) => e.chordSize === 2);
  assert.equal(chord.length, 2);
  assert.equal(daw.parsePitch('Bb3'), 58);
  assert.equal(daw.midiToName(69), 'A4');
  assert.equal(daw.parseDuration('q.'), 1.5);
});
test('midi smf export import round trip', () => {
  const score = daw.parseScoreText('A4:q C5:q E5:h', { bpm: 120, title: 'MidiTest' });
  score.addTrack('cello', 'cello', 1);
  score.addNote({ track: 'cello', instrument: 'cello', midi: 45, startBeat: 0, durationBeats: 4, articulation: 'pizzicato' });
  const bytes = daw.scoreToMidi(score.compile());
  assert.equal(String.fromCharCode(...bytes.slice(0, 4)), 'MThd');
  const parsed = daw.parseSmf(bytes);
  assert.equal(parsed.format, 1);
  assert.equal(parsed.ppq, 480);
  assert.ok(parsed.tracks.length >= 3);
  const { notes, tempoEvents } = daw.midiToNotes(parsed);
  assert.equal(notes.length, 4);
  assert.deepEqual(notes.map((n) => n.midi).sort((a, b) => a - b), [45, 69, 72, 76]);
  assert.ok(Math.abs(tempoEvents[0].bpm - 120) < 0.01);
  assert.deepEqual(daw.encodeVlq(0x2000), [0xc0, 0x00]);
  assert.equal(daw.decodeVlq(new Uint8Array([0x81, 0x00]), 0).value, 128);
});
test('midi running status and pitch bend parse', () => {
  const writer = new daw.MidiTrackWriter('x');
  writer.note(0, 480, 0, 60, 100);
  writer.pitchBendSemitones(0, 0, 1, 2);
  writer.controlChange(0, 0, daw.CC.expression, 90);
  const bytes = daw.buildSmf([writer], { ppq: 480, format: 0 });
  const parsed = daw.parseSmf(bytes);
  const types = parsed.tracks[0].events.map((e) => e.type);
  assert.ok(types.includes('noteOn'));
  assert.ok(types.includes('pitchBend'));
  assert.ok(types.includes('controlChange'));
  assert.equal(daw.instrumentForProgram(42), 'cello');
});
test('mixer pan eq compressor limiter automation', () => {
  const gains = daw.panGains(-1);
  assert.ok(gains.left > 0.99 && gains.right < 0.01);
  const center = daw.panGains(0);
  assert.ok(Math.abs(center.left - center.right) < 1e-9);
  const mixer = new daw.Mixer(SR, { ceilingDb: -1 });
  const strip = mixer.addChannel('violin1', { pan: -0.5, gainDb: 0, hallSend: 0.3 });
  strip.setEq({ highGainDb: 3, lowGainDb: -2 });
  strip.addAutomation(0, 'gainDb', -12);
  strip.addAutomation(1, 'gainDb', 0);
  assert.ok(Math.abs(strip.automationValue('gainDb', 0.5, 0) + 6) < 0.01);
  const mixed = mixer.mix({ violin1: sine(440, 0.3, 0.4) }, Math.round(0.3 * SR));
  assert.ok(daw.rms(mixed.left) > daw.rms(mixed.right));
  assert.ok(daw.rms(mixed.send) > 0);
  const comp = new daw.Compressor(SR, { thresholdDb: -20, ratio: 4 });
  const loud = sine(440, 0.4, 0.95);
  const compressed = comp.processStereo(loud, loud);
  assert.ok(daw.peak(compressed.left.slice(4000)) < daw.peak(loud));
  assert.ok(comp.gainReductionDb < 0);
  const limiter = new daw.Limiter(SR, -6);
  const limited = limiter.processStereo(sine(220, 0.2, 1), sine(220, 0.2, 1));
  assert.ok(daw.peak(limited.left) <= daw.dbToLin(-6) + 1e-6);
  const mastered = mixer.master(sine(440, 0.1, 2), sine(440, 0.1, 2));
  assert.ok(daw.peak(mastered.left) <= daw.dbToLin(-1) + 1e-6);
});
test('hall ir and fft convolution', () => {
  const ir = daw.generateImpulseResponse({ sampleRate: SR, duration: 0.7, predelayMs: 10, seed: 3 });
  assert.equal(ir.left.length, Math.round(0.7 * SR));
  assert.ok(daw.peak(ir.left) > 0);
  assert.ok(daw.measureRt60(ir.left, SR) > 0);
  const impulse = new Float32Array(64);
  impulse[0] = 1;
  const convolver = new daw.FftConvolver(new Float32Array([0.5, 0.25, 0.125]), 16);
  const out = convolver.processBlock(impulse);
  assert.ok(Math.abs(out[0] - 0.5) < 1e-5);
  assert.ok(Math.abs(out[1] - 0.25) < 1e-5);
  assert.ok(Math.abs(out[2] - 0.125) < 1e-5);
  const hall = new daw.HallReverb(SR, { preset: 'chamber', duration: 0.6, wet: 0.35 });
  const dry = sine(440, 0.25, 0.3);
  const wet = hall.processWithTail(dry, dry);
  assert.ok(wet.left.length > dry.length);
  assert.ok(daw.rms(wet.left.slice(dry.length)) > 0.0005);
  assert.ok(hall.describe().rt60Estimate > 0);
});
test('wav codec round trips', () => {
  const left = sine(440, 0.1, 0.4);
  const right = sine(660, 0.1, 0.3);
  for (const bitsPerSample of [16, 24]) {
    const bytes = daw.encodeWav([left, right], SR, { bitsPerSample });
    assert.equal(String.fromCharCode(...bytes.slice(0, 4)), 'RIFF');
    const decoded = daw.decodeWav(bytes);
    assert.equal(decoded.sampleRate, SR);
    assert.equal(decoded.channels.length, 2);
    assert.ok(Math.abs(decoded.channels[0][100] - left[100]) < 0.001);
  }
  const floatBytes = daw.encodeWav([left], SR, { bitsPerSample: 32, float: true });
  const floatDecoded = daw.decodeWav(floatBytes);
  assert.ok(Math.abs(floatDecoded.channels[0][50] - left[50]) < 1e-6);
});
test('fft thd and spectral analysis', () => {
  const pure = sine(440, 0.5, 0.6);
  const thdPure = daw.totalHarmonicDistortion(pure, 440, SR);
  assert.ok(thdPure.thd < 0.02, `thd ${thdPure.thd}`);
  const distorted = new Float32Array(pure.length);
  for (let i = 0; i < pure.length; i++) {
    distorted[i] = pure[i] + 0.18 * Math.sin((2 * Math.PI * 880 * i) / SR) + 0.09 * Math.sin((2 * Math.PI * 1320 * i) / SR);
  }
  const thdDist = daw.totalHarmonicDistortion(distorted, 440, SR);
  assert.ok(thdDist.thd > 0.2, `thd ${thdDist.thd}`);
  assert.ok(Math.abs(daw.dominantFrequency(pure, SR) - 440) < 15);
  assert.ok(daw.spectralCentroid(distorted, SR) > daw.spectralCentroid(pure, SR));
  assert.ok(daw.spectralFlatness(pure, SR) < 0.2);
  const analysis = daw.analyzeBuffer(pure, SR);
  assert.ok(Math.abs(analysis.peak - 0.6) < 0.01);
  assert.ok(daw.thdPlusNoise(pure, 440, SR).ratio < 0.05);
});
test('presets bank morph search', () => {
  assert.ok(daw.PRESETS.length >= 20);
  const warm = daw.getPreset('Warm Violin Section');
  assert.equal(daw.validatePreset(warm).valid, true);
  assert.ok(daw.searchPresets('pizzicato').length >= 2);
  assert.ok(daw.presetsForInstrument('cello').length >= 2);
  const bright = daw.getPreset('Bright Violins');
  const morphed = daw.morphPresets(warm, bright, 0.5);
  assert.ok(morphed.brightness > warm.brightness && morphed.brightness < bright.brightness);
  const bank = new daw.PresetBank();
  bank.add({ ...warm, name: 'Custom Warm' });
  assert.ok(bank.names().includes('Custom Warm'));
  const bank2 = new daw.PresetBank();
  bank2.importJson(bank.exportJson());
  assert.ok(bank2.names().includes('Custom Warm'));
});
test('engine renders score with hall and bounce', () => {
  const score = new daw.Score({ title: 'Render', bpm: 132 });
  score.addTrack('violin1', 'violin', 0);
  score.addTrack('viola', 'viola', 1);
  score.addTrack('cello', 'cello', 2);
  score.addTrack('bass', 'bass', 3);
  score.addChord('violin1', 'violin', [69, 76], 0, 2, { articulation: 'legato', dynamic: 'mf' });
  score.addNote({ track: 'viola', instrument: 'viola', midi: 64, startBeat: 0, durationBeats: 2, articulation: 'detache' });
  score.addNote({ track: 'cello', instrument: 'cello', midi: 52, startBeat: 0, durationBeats: 2, articulation: 'pizzicato' });
  score.addNote({ track: 'bass', instrument: 'bass', midi: 40, startBeat: 0, durationBeats: 2, articulation: 'pizzicato' });
  score.addNote({ track: 'violin1', instrument: 'violin', midi: 81, startBeat: 2, durationBeats: 1, articulation: 'spiccato', dynamic: 'f' });
  const engine = new daw.StringsEngine({ sampleRate: SR, hallPreset: 'chamber', hallDuration: 0.7, hallWet: 0.25 });
  const rendered = engine.renderScore(score, { tailSeconds: 0.5, normalize: true });
  assert.ok(rendered.voiceCount > 10);
  assert.ok(daw.rms(rendered.left) > 0.005);
  assert.ok(daw.peak(rendered.left) <= 0.93);
  assert.ok(rendered.meters.correlation > -1);
  const { wav } = engine.bounceWav(score, { tailSeconds: 0.3 });
  const decoded = daw.decodeWav(wav);
  assert.equal(decoded.channels.length, 2);
  const midi = engine.exportMidi(score);
  assert.equal(daw.midiToNotes(daw.parseSmf(midi)).notes.length, 6);
  const cost = daw.estimateRenderCost(rendered.compiled, engine.sections);
  assert.ok(cost.voices > 0 && cost.voiceSeconds > 0);
});
test('engine preset application and solo section', () => {
  const engine = new daw.StringsEngine({ sampleRate: SR, hallDuration: 0.5 });
  daw.applyPresetToEngine(engine, daw.getPreset('Solo Cello'));
  const rendered = engine.renderNote({ midi: 48, instrument: 'cello', durationSeconds: 0.5 });
  assert.ok(daw.rms(rendered.left) > 0.003);
  const solo = daw.createSoloist('violin');
  assert.equal(solo.playerCount, 1);
  assert.equal(solo.players[0].detuneCents, 0);
});
