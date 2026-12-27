import assert from 'node:assert/strict';
import test from 'node:test';
import * as daw8 from '../src/daw8/index.mjs';
const SR = 22050;
function sine(freq, duration = 0.5, sampleRate = SR, gain = 0.5) {
  const out = new Float32Array(Math.round(duration * sampleRate));
  for (let i = 0; i < out.length; i++) out[i] = gain * Math.sin((2 * Math.PI * freq * i) / sampleRate);
  return out;
}
test('util: note names, freq, db round trips', () => {
  assert.equal(daw8.noteNameToMidi('A4'), 69);
  assert.equal(daw8.noteNameToMidi('C#4'), 61);
  assert.equal(daw8.noteNameToMidi('Bb3'), 58);
  assert.equal(daw8.noteNameToMidi('H2'), 47);
  assert.equal(daw8.midiToNoteName(60), 'C4');
  assert.ok(Math.abs(daw8.midiToFreq(69) - 440) < 1e-9);
  assert.ok(Math.abs(daw8.freqToMidi(440) - 69) < 1e-9);
  assert.ok(Math.abs(daw8.gainToDb(daw8.dbToGain(-6)) + 6) < 1e-9);
  assert.throws(() => daw8.noteNameToMidi('XYZ'), /invalid note/);
});
test('util: seeded random is deterministic and gaussian sane', () => {
  const a = new daw8.SeededRandom(123);
  const b = new daw8.SeededRandom(123);
  for (let i = 0; i < 20; i++) assert.equal(a.next(), b.next());
  const c = new daw8.SeededRandom(9);
  const values = Array.from({ length: 4000 }, () => c.gaussian(0, 1));
  assert.ok(Math.abs(daw8.mean(values)) < 0.08);
  assert.ok(Math.abs(daw8.stdDev(values) - 1) < 0.08);
});
test('vowels: PL and EN inventories have F1-F4', () => {
  for (const id of ['a', 'e', 'i', 'o', 'u', 'y', 'ą', 'ę']) {
    const vowel = daw8.getVowel(id);
    assert.equal(vowel.formants.length, 4, id);
    assert.ok(vowel.formants[0] < vowel.formants[2]);
  }
  for (const id of ['ae', 'eh', 'ih', 'ee', 'ah', 'aw', 'oo', 'er']) assert.ok(daw8.isVowel(id), id);
  assert.ok(daw8.listVowels('pl').length >= 8);
  assert.ok(daw8.listVowels('en').length >= 10);
});
test('vowels: i has low F1 high F2, a has high F1', () => {
  assert.ok(daw8.getVowel('i').formants[0] < 350);
  assert.ok(daw8.getVowel('i').formants[1] > 2000);
  assert.ok(daw8.getVowel('a').formants[0] > 650);
  assert.ok(daw8.getVowel('u').formants[1] < 1000);
});
test('vowels: interpolation and diphthong glide move formants', () => {
  const mid = daw8.interpolateVowels('a', 'i', 0.5);
  assert.ok(mid.formants[0] < daw8.getVowel('a').formants[0]);
  assert.ok(mid.formants[0] > daw8.getVowel('i').formants[0]);
  const start = daw8.diphthongAt('ai', 0.1);
  const end = daw8.diphthongAt('ai', 1);
  assert.ok(end.formants[1] > start.formants[1]);
  assert.ok(daw8.vowelDistance('a', 'i') > daw8.vowelDistance('a', 'ah'));
  assert.equal(daw8.nearestVowel(daw8.getVowel('o').formants, 'pl').vowel.id, 'o');
});
test('vowels: soprano tuning raises F1 toward f0, voice scaling works', () => {
  const tuned = daw8.formantsForVoice('i', { f0: 880, formantScale: 1.14 });
  assert.ok(tuned.formants[0] > daw8.getVowel('i').formants[0] * 1.14);
  assert.ok(daw8.formantScaleForVoice('bass') < daw8.formantScaleForVoice('soprano'));
  const blended = daw8.blendVowelIds(['a', 'o'], [1, 1]);
  assert.equal(blended.formants.length, 4);
});
test('phonemes: Polish digraphs and diacritics', () => {
  assert.deepEqual(daw8.phonemeIds(daw8.textToPhonemes('chór', { lang: 'pl' })), ['ch', 'ó', 'r']);
  assert.ok(daw8.phonemeIds(daw8.textToPhonemes('szczęście', { lang: 'pl' })).includes('sz'));
  assert.ok(daw8.phonemeIds(daw8.textToPhonemes('śpiewa', { lang: 'pl' })).includes('ś'));
  assert.deepEqual(daw8.phonemeIds(daw8.textToPhonemes('rzeka', { lang: 'pl' })).slice(0, 1), ['ż']);
  assert.ok(daw8.phonemeIds(daw8.textToPhonemes('bank', { lang: 'pl' })).includes('ng'));
});
test('phonemes: English simplified grapheme rules', () => {
  assert.deepEqual(daw8.phonemeIds(daw8.textToPhonemes('light', { lang: 'en' })), ['l', 'ay', 't']);
  assert.ok(daw8.phonemeIds(daw8.textToPhonemes('the choir', { lang: 'en' })).includes('th'));
  assert.ok(daw8.phonemeIds(daw8.textToPhonemes('sing', { lang: 'en' })).includes('ng'));
  assert.ok(daw8.phonemeIds(daw8.textToPhonemes('sheep', { lang: 'en' })).includes('ee'));
});
test('phonemes: syllabification, lyrics, singability', () => {
  const syllables = daw8.syllabifyText('lu-men pacis', 'pl');
  assert.ok(syllables.length >= 3);
  assert.equal(daw8.mainVowelOfSyllable('lu'), 'u');
  assert.equal(daw8.lyricLineToSyllables('a-ve Ma-ri-a', 'pl').length, 5);
  assert.ok(daw8.countSyllables('ala ma kota', 'pl') >= 5);
  assert.ok(daw8.singabilityScore('la la la', 'pl') > daw8.singabilityScore('strzch', 'pl'));
  assert.deepEqual(daw8.vowelSequence('ala', 'pl'), ['a', 'a']);
});
test('phonemes: segment durations sum to note duration, vowel longest', () => {
  const phonemes = daw8.phonemesForSyllableText('stra', 'pl');
  const segments = daw8.segmentDurations(phonemes, 1.2);
  const total = segments.reduce((sum, s) => sum + s.duration, 0);
  assert.ok(Math.abs(total - 1.2) < 1e-9);
  const vowelSegment = segments.find((s) => s.phoneme.kind === 'vowel');
  assert.ok(segments.every((s) => s === vowelSegment || s.duration < vowelSegment.duration));
});
test('source: glottal pulse shape and vibrato envelope', () => {
  assert.equal(daw8.rosenbergPulse(0.9, 0.6), 0);
  assert.ok(daw8.rosenbergPulse(0.3, 0.6) > 0.5);
  assert.ok(daw8.lfPulse(0.35) > daw8.lfPulse(0.85));
  const vibrato = new daw8.Vibrato({ depthCents: 40, delaySec: 0.2, onsetSec: 0.3 });
  assert.equal(vibrato.centsAt(0.05), 0);
  assert.ok(vibrato.depthAt(1) > vibrato.depthAt(0.3));
  assert.ok(Math.abs(vibrato.ratioAt(0.05) - 1) < 1e-12);
});
test('source: breath noise and glottal render are finite, effort changes tilt', () => {
  const noise = new daw8.BreathNoise(SR, { seed: 4 }).render(4096, 0.5);
  assert.ok(daw8.rmsOf(noise) > 0.005);
  assert.ok(noise.every(Number.isFinite));
  const soft = new daw8.GlottalSource(SR, { seed: 2 });
  soft.setEffort(0.15);
  const loud = new daw8.GlottalSource(SR, { seed: 2 });
  loud.setEffort(0.95);
  assert.ok(soft.openQuotient > loud.openQuotient);
  assert.ok(soft.breathiness > loud.breathiness);
  const tone = loud.render(220, 0.4);
  assert.equal(tone.length, Math.round(0.4 * SR));
  assert.ok(daw8.rmsOf(tone) > 0.01);
});
test('formant: biquad resonator peaks near its frequency', () => {
  const resonator = new daw8.Biquad(SR).setResonator(800, 80, 1);
  assert.ok(resonator.magnitudeAt(800) > resonator.magnitudeAt(200));
  assert.ok(resonator.magnitudeAt(800) > resonator.magnitudeAt(3000));
  const lowpass = new daw8.Biquad(SR).setLowpass(500);
  assert.ok(lowpass.magnitudeAt(100) > lowpass.magnitudeAt(6000));
});
test('formant: voice renders pitched vowel, pitch detected', () => {
  const voice = new daw8.ChoirVoice({ sampleRate: SR, voiceType: 'alto', seed: 3 });
  const tone = voice.renderNote({ midi: 69, duration: 1.1, syllable: 'a', velocity: 0.8, articulation: 'legato' });
  assert.equal(tone.length, Math.round(1.1 * SR));
  assert.ok(daw8.peakOf(tone) > 0.05 && daw8.peakOf(tone) <= 0.99);
  const pitch = daw8.autocorrelatePitch(tone.slice(6000, 16000), { sampleRate: SR });
  assert.ok(Math.abs(pitch.midi - 69) < 0.6, JSON.stringify(pitch));
  assert.ok(pitch.confidence > 0.7);
});
test('formant: different vowels have different spectra', () => {
  const aTone = daw8.renderVowelTone('a', 60, 0.7, { sampleRate: SR, voiceType: 'tenor', seed: 5 });
  const iTone = daw8.renderVowelTone('i', 60, 0.7, { sampleRate: SR, voiceType: 'tenor', seed: 5 });
  const aCentroid = daw8.spectralCentroid(aTone.slice(4000, 12000), SR);
  const iCentroid = daw8.spectralCentroid(iTone.slice(4000, 12000), SR);
  assert.ok(Math.abs(aCentroid - iCentroid) > 80, aCentroid + ' vs ' + iCentroid);
  const curve = daw8.formantResponseCurve('a', { sampleRate: SR });
  assert.equal(curve.length, 64);
  assert.ok(curve.some((point) => point.db > -20));
});
test('formant: consonant syllable and articulations change envelope', () => {
  const voice = new daw8.ChoirVoice({ sampleRate: SR, voiceType: 'soprano', seed: 8 });
  const legato = voice.renderNote({ midi: 72, duration: 0.8, syllable: 'stra', articulation: 'legato', velocity: 0.7 });
  const staccato = voice.renderNote({ midi: 72, duration: 0.8, syllable: 'stra', articulation: 'staccato', velocity: 0.7 });
  const tailRms = (signal) => daw8.rmsOf(signal, Math.floor(signal.length * 0.75));
  assert.ok(tailRms(legato) > tailRms(staccato) * 2);
  assert.ok(daw8.effectiveDuration(1, 'staccato') < daw8.effectiveDuration(1, 'legato'));
  assert.ok(daw8.articulationEnvelope('marcato').accent > daw8.articulationEnvelope('legato').accent);
  assert.throws(() => daw8.articulationEnvelope('wild'), /unknown articulation/);
});
test('sections: SATB ranges, tessitura, penalties', () => {
  assert.deepEqual(daw8.SATB, ['soprano', 'alto', 'tenor', 'bass']);
  assert.ok(daw8.isInRange('soprano', 72));
  assert.ok(!daw8.isInRange('bass', 72));
  assert.ok(daw8.rangePenalty('bass', 72) > daw8.rangePenalty('bass', 50));
  assert.equal(daw8.sectionRange('tenor').lowName, 'C3');
});
test('sections: divisi splits singers across pitches', () => {
  const section = new daw8.ChoirSection('alto', 9, { seed: 1 });
  const assigned = section.assignDivisi([67, 64, 60]);
  assert.equal(assigned.length, 3);
  assert.equal(assigned.reduce((sum, group) => sum + group.singers.length, 0), 9);
  assert.ok(assigned.every((group) => group.singers.length === 3));
  const choir = daw8.createSATB({ singersPerSection: 4 });
  assert.equal(daw8.totalSingers(choir), 16);
  const gains = daw8.balanceGains(choir);
  assert.ok(Object.values(gains).every((gain) => gain > 0));
});
test('sections: chord assignment, crossing and parallel checks', () => {
  const assignment = daw8.assignChordToSATB([48, 55, 60, 64]);
  assert.equal(assignment.soprano, 64);
  assert.equal(assignment.bass, 48);
  assert.equal(daw8.checkVoiceCrossing(assignment).length, 0);
  assert.ok(daw8.checkVoiceCrossing({ soprano: 60, alto: 65, tenor: 55, bass: 48 }).length > 0);
  const parallels = daw8.checkParallelFifthsOctaves(
    { soprano: 67, bass: 48 },
    { soprano: 69, bass: 50 },
  );
  assert.ok(parallels.some((problem) => problem.type === 'parallel-fifths'));
  assert.ok(daw8.voiceLeadingCost(assignment, assignment).total <= 0);
});
test('score: dynamics and durations', () => {
  assert.ok(daw8.dynamicToVelocity('pp') < daw8.dynamicToVelocity('mf'));
  assert.ok(daw8.dynamicToVelocity('ff') > daw8.dynamicToVelocity('f'));
  assert.equal(daw8.velocityToDynamic(0.6), 'mf');
  assert.equal(daw8.parseDurationBeats('q'), 1);
  assert.equal(daw8.parseDurationBeats('h.'), 3);
  assert.ok(Math.abs(daw8.parseDurationBeats('8t') - 1 / 3) < 1e-9);
  assert.throws(() => daw8.parseDurationBeats('banana'), /unknown duration/);
});
test('score: chord symbols and roman numerals', () => {
  assert.deepEqual(daw8.parseChordSymbol('Cmaj7', 4).pitches, [60, 64, 67, 71]);
  assert.deepEqual(daw8.parseChordSymbol('Dm7', 4).pitches, [62, 65, 69, 72]);
  assert.equal(daw8.parseChordSymbol('G/B', 4).bass, 59);
  assert.deepEqual(daw8.romanChord('V', 60).pitches, [67, 71, 74]);
  assert.deepEqual(daw8.romanChord('ii', 60).pitches, [62, 65, 69]);
});
test('score: tempo map with ritardando', () => {
  const tempo = new daw8.TempoMap([{ beat: 0, bpm: 60 }, { beat: 8, bpm: 60, ritardandoTo: 30, ritardandoBeats: 4 }]);
  assert.ok(Math.abs(tempo.beatToSeconds(4) - 4) < 0.02);
  assert.ok(tempo.durationSeconds(10, 2) > 2.4);
  assert.ok(Math.abs(tempo.secondsToBeat(tempo.beatToSeconds(6)) - 6) < 0.05);
});
test('score: compiler handles parts, lyrics, rests, ties, phrases', () => {
  const compiled = daw8.compileScore({
    title: 'Ave',
    tempo: 60,
    parts: {
      soprano: { lyrics: 'a-ve', notes: [{ note: 'E5', beats: 2 }, { note: 'E5', beats: 1, tie: true }, { rest: true, beats: 1 }, { note: 'D5', beats: 2, breathAfter: true }] },
      bass: ['C3:w'],
    },
  });
  const soprano = compiled.events.filter((event) => event.section === 'soprano');
  assert.equal(soprano.length, 2);
  assert.equal(soprano[0].duration, 3);
  assert.equal(soprano[0].syllable, 'a');
  assert.ok(soprano[1].phraseId > soprano[0].phraseId || soprano[1].start >= 4);
  assert.equal(compiled.duration, 6);
  assert.equal(daw8.scoreStats(compiled).notes, 3);
});
test('score: compiler chords block, divisi notes, warnings, validation', () => {
  const compiled = daw8.compileScore({
    tempo: 72,
    dynamic: 'f',
    chords: [{ chord: 'C', duration: 'h', syllable: 'lu' }, { roman: 'V', duration: 'h', syllable: 'men' }],
    parts: { soprano: [{ notes: [76, 72], beats: 2, syllable: 'a' }, { note: 'C7', beats: 1 }] },
  });
  assert.ok(compiled.events.length >= 10);
  assert.ok(compiled.events.some((event) => event.divisiCount === 2));
  assert.ok(compiled.warnings.some((warning) => warning.message.includes('outside')));
  assert.ok(daw8.validateScore(compiled).some((problem) => problem.type === 'range'));
  const transposed = daw8.transposeEvents(compiled.events, 2);
  assert.equal(transposed[0].midi, compiled.events[0].midi + 2);
});
test('score: melody line parsing and crescendo', () => {
  const notes = daw8.parseMelodyLine('C5:q D5:8 r:8 E5:h');
  assert.equal(notes.length, 4);
  assert.equal(notes[2].rest, true);
  const compiled = daw8.compileScore({ tempo: 60, parts: { soprano: notes } });
  const swelled = daw8.crescendoEvents(compiled.events, 'pp', 'ff', 0, 3);
  assert.ok(swelled[swelled.length - 1].velocity > swelled[0].velocity);
});
test('humanize: seeded, bounded, articulation-aware', () => {
  const compiled = daw8.compileScore({ tempo: 72, parts: { soprano: [{ note: 'C5', beats: 1 }, { note: 'D5', beats: 1, articulation: 'staccato' }] } });
  const a = daw8.humanizeEvents(compiled.events, { seed: 7, timingMs: 20, pitchCents: 10 });
  const b = daw8.humanizeEvents(compiled.events, { seed: 7, timingMs: 20, pitchCents: 10 });
  assert.deepEqual(a.map((e) => e.start), b.map((e) => e.start));
  assert.ok(a.every((e) => Math.abs(e.timingOffsetSec) < 0.12));
  assert.ok(a.every((e) => e.velocity > 0 && e.velocity <= 1));
  const spread = daw8.ensembleSpread(12, { seed: 2 });
  assert.equal(spread.length, 12);
  assert.ok(daw8.stdDev(spread.map((s) => s.detuneCents)) > 1);
});
test('humanize: drift, swing, rubato, breath gaps, just intonation', () => {
  const compiled = daw8.compileScore({ tempo: 60, parts: { soprano: Array.from({ length: 12 }, () => ({ note: 'E5', beats: 1 })) } });
  const drifted = daw8.applyPitchDrift(compiled.events, { seed: 3, maxDriftCents: 12 });
  assert.ok(drifted.every((e) => Math.abs(e.detuneCents) <= 12.5));
  const swung = daw8.swingEvents([{ start: 0.5, beat: 0.5, duration: 0.5, section: 'soprano', midi: 72, velocity: 0.7 }], { bpm: 60, swing: 0.2 });
  assert.ok(swung[0].start > 0.5);
  assert.ok(daw8.rubatoEvents(compiled.events, { amount: 0.05 }).length === compiled.events.length);
  const breathed = daw8.breathGaps(compiled.events, { maxPhraseSec: 4, gapSec: 0.4 });
  assert.ok(breathed[breathed.length - 1].start > compiled.events[compiled.events.length - 1].start);
  const just = daw8.intonationAdjust([{ midi: 64, section: 'soprano', start: 0, duration: 1, velocity: 0.7 }], { tonicPc: 0, amount: 1 });
  assert.equal(just[0].justIntonationCents, -14);
});
test('mixer: strips, pan, solo/mute, compressor, limiter', () => {
  const mixer = new daw8.Mixer({ sampleRate: SR });
  mixer.addChannel('soprano', { pan: -0.6, gainDb: -3 });
  mixer.addChannel('bass', { pan: 0.6, muted: true });
  const result = mixer.mix({ soprano: sine(440, 0.4), bass: sine(110, 0.4) });
  assert.equal(result.meters.bass.muted, true);
  assert.ok(daw8.rmsOf(result.buffer.channels[0]) > daw8.rmsOf(result.buffer.channels[1]));
  assert.ok(result.peak <= 0.95);
  const loud = { sampleRate: SR, channels: [sine(220, 0.3, SR, 1.4), sine(220, 0.3, SR, 1.4)] };
  const compressed = new daw8.Compressor({ thresholdDb: -18, ratio: 4 }).processBuffer(loud);
  assert.ok(compressed.maxReductionDb > 2);
  const limited = new daw8.Limiter({ ceiling: 0.8 }).processBuffer(loud);
  assert.ok(daw8.bufferPeak(limited) <= 0.8001);
});
test('mixer: width, crossfade, levels, saturation', () => {
  const buffer = { sampleRate: SR, channels: [sine(330, 0.3), sine(330, 0.3)] };
  const wide = daw8.stereoWidth({ sampleRate: SR, channels: [sine(330, 0.3), sine(550, 0.3)] }, 1.4);
  assert.ok(daw8.bufferRms(wide) > 0);
  const joined = daw8.crossfadeBuffers(buffer, buffer, 0.1);
  assert.ok(joined.channels[0].length < buffer.channels[0].length * 2);
  const levels = daw8.analyzeLevels(buffer);
  assert.ok(levels.crestDb > 2 && levels.crestDb < 5);
  assert.ok(daw8.bufferPeak(daw8.saturateBuffer(buffer, 2, 0.5)) <= 1);
  assert.ok(daw8.bufferPeak(daw8.applyFade(buffer, 0.05, 0.05)) > 0);
});
test('fft: transform round trip and spectrum peak', () => {
  const real = new Float64Array([1, 0, 0, 0, 0, 0, 0, 0]);
  const imag = new Float64Array(8);
  daw8.fft(real, imag);
  assert.ok([...real].every((value) => Math.abs(value - 1) < 1e-9));
  daw8.fft(real, imag, true);
  assert.ok(Math.abs(real[0] - 1) < 1e-9);
  const peaks = daw8.peakFrequencies(sine(440, 0.6), { sampleRate: SR });
  const strongest = peaks.reduce((best, peak) => (peak.magnitude > best.magnitude ? peak : best), peaks[0]);
  assert.ok(Math.abs(strongest.freq - 440) < 8, JSON.stringify(peaks));
  assert.ok(Math.abs(daw8.spectralCentroid(sine(440, 0.6), SR) - 440) < 60);
  assert.ok(daw8.spectralFlatness(sine(440, 0.6), SR) < 0.2);
  assert.throws(() => daw8.fft(new Float64Array(3), new Float64Array(3)), /power of two/);
});
test('fft: spectrogram, pitch, formant estimate, convolution', () => {
  const spec = daw8.spectrogram(sine(330, 0.8), { sampleRate: SR, frameSize: 1024, hopSize: 512 });
  assert.ok(spec.frames.length > 10);
  const pitch = daw8.autocorrelatePitch(sine(261.63, 0.6), { sampleRate: SR });
  assert.ok(Math.abs(pitch.midi - 60) < 0.35);
  assert.equal(daw8.autocorrelatePitch(new Float32Array(4096), { sampleRate: SR }).freq, 0);
  const convolved = daw8.convolveFft(new Float32Array([1, 2, 3]), new Float32Array([1, 1]));
  assert.deepEqual([...convolved].map((v) => Math.round(v)), [1, 3, 5, 3]);
  const analysis = daw8.analyzeSignal(sine(440, 0.6), SR);
  assert.ok(analysis.centroid > 300);
});
test('reverb: generated hall IR decays, has predelay and stereo difference', () => {
  const ir = daw8.generateHallIR({ hall: 'chapel', sampleRate: SR, duration: 1.6, seed: 12 });
  assert.equal(ir.channels.length, 2);
  assert.ok(daw8.rmsOf(ir.channels[0], 0, Math.round(0.01 * SR)) < 0.01);
  const early = daw8.rmsOf(ir.channels[0], Math.round(0.08 * SR), Math.round(0.35 * SR));
  const late = daw8.rmsOf(ir.channels[0], Math.round(1.25 * SR), Math.round(1.55 * SR));
  assert.ok(early > late * 1.6, early + ' vs ' + late);
  assert.ok(ir.channels[0].some((value, index) => Math.abs(value - ir.channels[1][index]) > 0.001));
  assert.ok(daw8.estimateRt60(ir.channels[0], SR) > 0.3);
  assert.ok(daw8.earlyReflectionPattern({ size: 1 }).length >= 10);
});
test('reverb: convolution adds tail, Schroeder runs', () => {
  const dry = { sampleRate: SR, channels: [sine(440, 0.35), sine(440, 0.35)] };
  const wet = daw8.applyReverb(dry, { hall: 'chamber', wet: 0.4, duration: 0.9, seed: 5 });
  assert.ok(wet.channels[0].length > dry.channels[0].length);
  assert.ok(daw8.rmsOf(wet.channels[0], dry.channels[0].length + 2000) > 0.0005);
  const schroeder = new daw8.SchroederReverb(SR, { wet: 0.35 });
  const processed = schroeder.process(sine(330, 0.3));
  assert.ok(processed.every(Number.isFinite));
  assert.ok(daw8.recommendedWetForTempo(60, 4) < daw8.recommendedWetForTempo(140, 1));
});
test('wav: 16/24/float round trips with metadata', () => {
  const audio = { sampleRate: SR, channels: [sine(440, 0.25), sine(554, 0.25)] };
  for (const bitDepth of [16, 24, 32]) {
    const encoded = daw8.encodeWav(audio, { bitDepth, metadata: { title: 'Chór', artist: 'daw8' } });
    assert.ok(Buffer.isBuffer(encoded));
    assert.equal(encoded.toString('ascii', 0, 4), 'RIFF');
    const decoded = daw8.decodeWav(encoded);
    assert.equal(decoded.sampleRate, SR);
    assert.equal(decoded.channels.length, 2);
    assert.equal(decoded.metadata.title, 'Chór');
    assert.ok(Math.abs(decoded.channels[0][100] - audio.channels[0][100]) < 0.002);
    assert.equal(daw8.wavInfo(encoded).bitDepth, bitDepth);
  }
  assert.throws(() => daw8.decodeWav(Buffer.from('not wav at all........')), /RIFF|too small/);
});
test('midi: VLQ and SMF export/import round trip with lyrics', () => {
  assert.deepEqual(daw8.encodeVlq(0), [0]);
  assert.deepEqual(daw8.encodeVlq(128), [0x81, 0x00]);
  assert.equal(daw8.decodeVlq(Buffer.from([0x81, 0x00]), 0).value, 128);
  const compiled = daw8.compileScore({
    title: 'Lumen',
    tempo: 72,
    parts: {
      soprano: [{ note: 'E5', beats: 2, syllable: 'lu' }, { note: 'D5', beats: 2, syllable: 'men' }],
      bass: [{ note: 'C3', beats: 4, syllable: 'lu' }],
    },
  });
  const exported = daw8.exportMidi(compiled.events, { bpm: 72, title: 'Lumen' });
  assert.equal(exported.toString('ascii', 0, 4), 'MThd');
  const imported = daw8.importMidi(exported);
  assert.equal(imported.events.length, 3);
  assert.ok(Math.abs(imported.bpm - 72) < 0.1);
  assert.ok(imported.tracks.some((track) => track.name === 'soprano'));
  assert.ok(imported.events.some((event) => event.syllable === 'men'));
  assert.equal(imported.events.find((event) => event.midi === 76).section, 'soprano');
  const summary = daw8.midiRoundTripSummary(compiled.events, { bpm: 72 });
  assert.equal(summary.importedNotes, summary.originalNotes);
});
test('presets: catalog, blend, validation, mood', () => {
  const ids = daw8.listPresets().map((preset) => preset.id);
  for (const id of ['cathedral', 'chamber', 'gospel', 'boysChoir', 'filmEpic', 'gregorian']) assert.ok(ids.includes(id), id);
  const blended = daw8.blendPresets('chamber', 'cathedral', 0.5);
  assert.ok(blended.wet > daw8.getPreset('chamber').wet);
  assert.ok(blended.wet < daw8.getPreset('cathedral').wet);
  assert.equal(daw8.validatePreset({ wet: 2 }).length, 1);
  assert.equal(daw8.presetForMood('epic').id, 'filmEpic');
  assert.throws(() => daw8.getPreset('nope'), /unknown choir preset/);
});
test('render: full SATB score to stereo buffer with reverb tail', () => {
  const engine = daw8.createChoirEngine({ preset: 'chamber', sampleRate: SR, seed: 21 });
  const compiled = engine.compile({
    title: 'Lumen',
    tempo: 72,
    parts: {
      soprano: { lyrics: 'lu-men', notes: [{ note: 'E5', beats: 2 }, { note: 'D5', beats: 2 }] },
      alto: [{ note: 'C5', beats: 4, syllable: 'lu' }],
      tenor: [{ note: 'G4', beats: 4, syllable: 'lu' }],
      bass: [{ note: 'C3', beats: 4, syllable: 'lu' }],
    },
  });
  const rendered = engine.render(compiled, { singersPerSection: 3 });
  assert.equal(rendered.buffer.channels.length, 2);
  assert.ok(rendered.duration > compiled.duration);
  assert.ok(rendered.levels.peak > 0.3 && rendered.levels.peak <= 0.91);
  assert.ok(rendered.levels.rms > 0.01);
  assert.ok(Object.keys(rendered.stems).length === 4);
  assert.ok(rendered.ir.channels.length === 2);
});
test('render: divisi chord, unison, cost estimate, determinism of levels', () => {
  const compiled = daw8.compileScore({
    tempo: 60,
    parts: { soprano: [{ notes: [76, 72, 69], beats: 2, syllable: 'a' }], alto: [{ notes: [67, 64], beats: 2, syllable: 'a' }] },
  });
  const rendered = daw8.renderChoir(compiled.events, { sampleRate: 16000, preset: 'intimate', singersPerSection: 6, seed: 4 });
  assert.ok(rendered.levels.rms > 0.005);
  const unison = daw8.renderUnison(72, { sampleRate: 16000, preset: 'gregorian', singersPerSection: 2, duration: 0.9 });
  assert.ok(unison.levels.peak > 0.2);
  const cost = daw8.estimateRenderCost(compiled.events, { singersPerSection: 6 });
  assert.equal(cost.events, compiled.events.length);
  assert.ok(cost.singerNoteSeconds > cost.totalNoteSeconds);
});
test('render: dynamics and articulation audible in rendered energy', () => {
  const make = (dynamic, articulation) => daw8.compileScore({
    tempo: 60,
    parts: { soprano: [{ note: 'A4', beats: 2, syllable: 'a', dynamic, articulation }] },
  }).events;
  const quiet = daw8.renderChoir(make('pp', 'legato'), { sampleRate: 16000, preset: 'intimate', singersPerSection: 2, reverb: false, normalize: false, humanize: false });
  const loud = daw8.renderChoir(make('ff', 'marcato'), { sampleRate: 16000, preset: 'intimate', singersPerSection: 2, reverb: false, normalize: false, humanize: false });
  assert.ok(loud.levels.rms > quiet.levels.rms * 1.8, loud.levels.rms + ' vs ' + quiet.levels.rms);
});
test('engine: score to WAV and MIDI, analysis, systems list', () => {
  const engine = daw8.createChoirEngine({ preset: 'boysChoir', sampleRate: SR });
  const { wav, compiled } = engine.renderScoreToWav({
    title: 'Ave',
    tempo: 80,
    chords: [{ chord: 'F', duration: 'h', syllable: 'a' }, { chord: 'C', duration: 'h', syllable: 've' }],
  }, { singersPerSection: 2 });
  assert.ok(Buffer.isBuffer(wav));
  assert.equal(engine.decodeWav(wav).metadata.title, 'Ave');
  assert.ok(engine.exportMidi(compiled, { bpm: 80 }).length > 100);
  assert.ok(daw8.DAW8_SYSTEMS.includes('convolution-hall'));
  assert.ok(daw8.quickChoirWav({ tempo: 80, parts: { soprano: [{ note: 'C5', beats: 1, syllable: 'a' }] } }, { sampleRate: 16000, singersPerSection: 1 }).length > 1000);
});
