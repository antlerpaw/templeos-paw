import assert from 'node:assert/strict';
import test from 'node:test';
import * as daw from '../src/daw14/index.mjs';

const SR = 16000;

function sine(freq, seconds, sampleRate = SR, gain = 0.8) {
  const out = new Float32Array(Math.round(seconds * sampleRate));
  for (let i = 0; i < out.length; i++) {
    out[i] = gain * Math.sin((2 * Math.PI * freq * i) / sampleRate);
  }
  return out;
}

function approx(actual, expected, tolerance, message) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${message ?? ''} expected ${actual} ≈ ${expected} ±${tolerance}`);
}

test('rng is deterministic, forkable and gaussian is sane', () => {
  const a = new daw.Rng(42);
  const b = new daw.Rng(42);
  const seqA = Array.from({ length: 20 }, () => a.next());
  const seqB = Array.from({ length: 20 }, () => b.next());
  assert.deepEqual(seqA, seqB);
  assert.notDeepEqual(seqA, Array.from({ length: 20 }, () => new daw.Rng(43).next()));
  const rng = new daw.Rng('choir');
  let sum = 0;
  for (let i = 0; i < 4000; i++) {
    sum += rng.gaussian(10, 2);
  }
  approx(sum / 4000, 10, 0.2, 'gaussian mean');
  const child1 = new daw.Rng(7).fork('soprano');
  const child2 = new daw.Rng(7).fork('soprano');
  assert.equal(child1.next(), child2.next());
  const pink = new daw.PinkNoise(3);
  const buffer = pink.fill(new Float32Array(4096));
  assert.ok(daw.rmsOf(buffer) > 0.01);
});

test('fft finds a sine peak and fft convolution matches direct', () => {
  const signal = sine(440, 0.5, SR);
  const peaks = daw.spectrumPeaks(signal, SR, { maxPeaks: 3 });
  approx(peaks[0].frequency, 440, 4, 'fft peak');
  const rng = new daw.Rng(11);
  const a = Float32Array.from({ length: 300 }, () => rng.next() * 2 - 1);
  const b = Float32Array.from({ length: 200 }, () => rng.next() * 2 - 1);
  const direct = daw.convolveDirect(a, b);
  const fast = daw.convolveFft(a, b);
  assert.equal(fast.length, direct.length);
  for (let i = 0; i < direct.length; i += 17) {
    approx(fast[i], direct[i], 1e-3, `convolution sample ${i}`);
  }
  const real = new Float64Array([1, 0, 0, 0]);
  const imag = new Float64Array(4);
  daw.fft(real, imag);
  assert.deepEqual([...real], [1, 1, 1, 1]);
  daw.fft(real, imag, true);
  approx(real[0], 1, 1e-12);
  assert.throws(() => daw.fft(new Float64Array(3), new Float64Array(3)), RangeError);
});

test('biquad lowpass attenuates highs, resonator rings at formant', () => {
  const lowpass = daw.Biquad.create(SR, 'lowpass', 500, 0.707);
  assert.ok(lowpass.magnitudeAt(100) > 0.9);
  assert.ok(lowpass.magnitudeAt(6000) < 0.05);
  const peaking = daw.Biquad.create(SR, 'peaking', 1000, 1, 12);
  assert.ok(peaking.magnitudeAt(1000) > 3);
  const resonator = new daw.Resonator(SR).set(800, 90, 1);
  const impulse = new Float32Array(4096);
  impulse[0] = 1;
  const out = new Float32Array(4096);
  for (let i = 0; i < impulse.length; i++) {
    out[i] = resonator.process(impulse[i]);
  }
  assert.ok(daw.rmsOf(out.slice(100, 2000)) > 0.001);
  const peaks = daw.spectrumPeaks(out, SR, { maxPeaks: 2 });
  approx(peaks[0].frequency, 800, 60, 'resonator peak');
});

test('polish g2p: digraphs, palatalisation, devoicing, nasals', () => {
  assert.deepEqual(daw.wordToPhonemes('chór', 'pl'), ['ch', 'u', 'r']);
  const szczescie = daw.wordToPhonemes('szczęście', 'pl');
  assert.equal(szczescie[0], 'sz');
  assert.equal(szczescie[1], 'cz');
  assert.ok(szczescie.includes('ś'));
  assert.ok(szczescie.includes('ć'));
  assert.deepEqual(daw.wordToPhonemes('chleb', 'pl'), ['ch', 'l', 'e', 'p']);
  const swieta = daw.wordToPhonemes('święta', 'pl');
  assert.equal(swieta[0], 'ś');
  assert.ok(swieta.includes('n'));
  assert.ok(!swieta.includes('ę'));
  assert.equal(daw.wordToPhonemes('przepraszam', 'pl')[1], 'sz');
  assert.equal(daw.wordToPhonemes('rzeka', 'pl')[0], 'ż');
  const text = daw.textToPhonemes('Święta noc', 'pl');
  assert.ok(text.length >= 8);
  assert.ok(daw.phonemesToIpa(text).length > 0);
});

test('english g2p: dictionary and rules', () => {
  assert.deepEqual(daw.wordToPhonemes('hallelujah', 'en'), ['h', 'ae', 'l', 'ih', 'l', 'uw', 'j', 'ax']);
  assert.ok(daw.wordToPhonemes('sing', 'en').includes('ng'));
  assert.ok(daw.wordToPhonemes('light', 'en').includes('ay'));
  assert.ok(daw.wordToPhonemes('beautiful', 'en').includes('uw'));
  const ruled = daw.wordToPhonemes('shadow', 'en');
  assert.equal(ruled[0], 'sh');
  assert.throws(() => daw.wordToPhonemes('test', 'de'), RangeError);
});

test('formant tables, scaling, interpolation and syllables', () => {
  const a = daw.scaledFormants('a', 1);
  assert.equal(a.f.length, 4);
  assert.ok(a.f[0] > 600 && a.f[0] < 850);
  const soprano = daw.scaledFormants('a', 1.16);
  const bass = daw.scaledFormants('a', 0.88);
  assert.ok(soprano.f[0] > bass.f[0]);
  const mid = daw.interpolateFormants('a', 'i', 0.5, 1);
  assert.ok(mid.f[1] > a.f[1]);
  assert.ok(mid.f[1] < daw.scaledFormants('i', 1).f[1]);
  const syllables = daw.syllabify(daw.wordToPhonemes('alleluja', 'pl'));
  assert.ok(syllables.length >= 3);
  assert.ok(syllables.every((syllable) => syllable.nucleus));
  const durations = daw.allocatePhonemeDurations(['sz', 'a', 'm', 'e', 'n'], 1.2);
  approx(durations.reduce((x, y) => x + y, 0), 1.2, 1e-9, 'duration allocation');
  assert.ok(durations[1] > durations[0]);
  assert.equal(daw.vowelForPitch('u', 800), 'o');
});

test('glottal pulse, voice qualities and vibrato envelope', () => {
  assert.equal(daw.glottalFlowPulse(0.9, 0.55, 1.8), 0);
  assert.ok(daw.glottalFlowPulse(0.25, 0.55, 1.8) > 0.5);
  const modal = daw.lfPulseParameters(1.0);
  const breathy = daw.lfPulseParameters(2.2);
  assert.ok(breathy.openQuotient > modal.openQuotient);
  const source = new daw.GlottalSource(SR, { seed: 5, quality: 'breathy' });
  const tone = source.renderTone(220, 0.4);
  assert.ok(daw.rmsOf(tone) > 0.005);
  const vibrato = new daw.Vibrato({ delaySec: 0.1, rampSec: 0.3, depthCents: 40 });
  assert.equal(vibrato.depthEnvelopeAt(0.05), 0);
  assert.equal(vibrato.depthEnvelopeAt(0.5), 1);
  const contour = daw.PitchContour.scoop(0.1, -60);
  assert.equal(contour.centsAt(0), -60);
  approx(contour.centsAt(0.1), 0, 1e-9);
});

test('singer renders vowels at pitch and words with consonants', () => {
  const singer = new daw.Singer(22050, { voiceType: 'alto', seed: 3, detuneCents: 0, timingOffsetSec: 0 });
  const vowel = singer.renderNote(220, 0.5, ['a']);
  assert.ok(daw.rmsOf(vowel) > 0.02);
  assert.ok(daw.peakOf(vowel) < 0.8);
  const pitch = daw.estimateF0Yin(vowel, 22050);
  approx(pitch.f0, 220, 8, 'singer f0');
  assert.ok(pitch.confidence > 0.7);
  const wordSinger = new daw.Singer(22050, { voiceType: 'alto', seed: 3 });
  const word = wordSinger.renderWord('święta noc', 262, 1.0, 'pl');
  assert.ok(daw.rmsOf(word) > 0.02);
  assert.ok(daw.peakOf(word) < 1.2);
  const nasal = new daw.Singer(22050, { voiceType: 'bass', seed: 3 }).renderNote(131, 0.5, ['m']);
  assert.ok(daw.rmsOf(nasal) > 0.01);
  assert.ok(daw.peakOf(nasal) < 0.8);
});

test('singer is deterministic per seed and formants show in spectrum', () => {
  const render = (seed) => new daw.Singer(22050, { voiceType: 'bass', seed }).renderNote(110, 0.6, ['a']);
  const first = render(9);
  const second = render(9);
  const other = render(10);
  assert.deepEqual([...first.slice(0, 500)], [...second.slice(0, 500)]);
  assert.notDeepEqual([...first.slice(0, 500)], [...other.slice(0, 500)]);
  const formants = daw.estimateFormants(first, 22050);
  assert.ok(formants.F1 > 480 && formants.F1 < 850, `F1=${formants.F1}`);
  assert.ok(formants.F2 > 750 && formants.F2 < 1300, `F2=${formants.F2}`);
});

test('note names, tempo map and dynamics curve', () => {
  assert.equal(daw.parseNoteName('A4'), 69);
  assert.equal(daw.parseNoteName('C#5'), 73);
  assert.equal(daw.parseNoteName('Bb3'), 58);
  assert.equal(daw.noteName(69), 'A4');
  approx(daw.midiToFreq(69), 440, 1e-9);
  const tempo = new daw.TempoMap([{ beat: 0, bpm: 60 }, { beat: 4, bpm: 120 }]);
  approx(tempo.beatToSeconds(4), 4, 1e-9);
  approx(tempo.beatToSeconds(6), 5, 1e-9);
  approx(tempo.secondsToBeat(5), 6, 1e-9);
  const rit = tempo.withRitardando(4, 8, 40);
  assert.ok(rit.bpmAtBeat(8) < 60);
  const dynamics = new daw.DynamicCurve([{ beat: 0, dynamic: 'pp' }, { beat: 8, dynamic: 'ff' }]);
  assert.ok(dynamics.atBeat(8).gain > dynamics.atBeat(0).gain);
  assert.ok(dynamics.atBeat(4).gain > dynamics.atBeat(0).gain);
  assert.ok(dynamics.atBeat(4).gain < dynamics.atBeat(8).gain);
});

test('score compiler: ties, articulations, melisma, lyrics', () => {
  const score = {
    bpm: 60,
    language: 'pl',
    parts: {
      S: [
        { beat: 0, durationBeats: 1, note: 'C5', lyric: 'a', tieToNext: true },
        { beat: 1, durationBeats: 1, note: 'C5', tieFromPrevious: true },
        { beat: 2, durationBeats: 1, note: 'D5', lyric: '_' },
        { beat: 3, durationBeats: 1, note: 'E5', lyric: 'men', articulation: 'staccato' },
      ],
      B: [{ beat: 0, durationBeats: 4, note: 'C3', lyric: 'a' }],
    },
  };
  const compiled = daw.compileScore(score);
  assert.equal(compiled.parts.S.length, 3);
  approx(compiled.parts.S[0].durationBeats, 2, 1e-9);
  assert.deepEqual(compiled.parts.S[1].phonemes, ['a']);
  assert.ok(compiled.parts.S[2].durationSec < 0.6);
  assert.ok(compiled.parts.S[2].phonemes.includes('m'));
  assert.equal(compiled.parts.B[0].voiceType, 'bass');
  assert.equal(daw.validateScore(score).valid, true);
  assert.equal(daw.validateScore({ parts: { S: [{ beat: -1, durationBeats: 0 }] } }).valid, false);
});

test('divisi splitting and seeded humanisation', () => {
  const compiled = daw.compileScore({
    bpm: 72,
    parts: {
      S: [
        { beat: 0, durationBeats: 2, midi: [72, 69], lyric: 'a' },
        { beat: 2, durationBeats: 2, midi: 74, lyric: 'men' },
      ],
    },
  });
  const voices = daw.splitDivisi(compiled.parts.S, 2);
  assert.equal(voices.length, 2);
  assert.equal(voices[0][0].midi, 72);
  assert.equal(voices[1][0].midi, 69);
  assert.equal(voices[0][1].midi, 74);
  assert.equal(voices[1][1].midi, 74);
  const human1 = daw.humanizeEvents(compiled.parts.S, { seed: 5, timingMs: 10 });
  const human2 = daw.humanizeEvents(compiled.parts.S, { seed: 5, timingMs: 10 });
  assert.deepEqual(human1.map((e) => e.startSec), human2.map((e) => e.startSec));
  human1.forEach((event, index) => {
    assert.ok(Math.abs(event.timingOffsetSec) < 0.05);
    assert.ok(event.gain > 0);
    assert.equal(event.midi, compiled.parts.S[index].midi);
  });
});

test('voice leading analysis catches parallel fifths and ranges', () => {
  const compiled = daw.compileScore({
    bpm: 72,
    parts: {
      S: [
        { beat: 0, durationBeats: 1, note: 'G4' },
        { beat: 1, durationBeats: 1, note: 'A4' },
      ],
      A: [
        { beat: 0, durationBeats: 1, note: 'C4' },
        { beat: 1, durationBeats: 1, note: 'D4' },
      ],
      B: [{ beat: 0, durationBeats: 1, note: 'C2' }],
    },
  });
  const issues = daw.analyzeVoiceLeading(compiled);
  assert.ok(issues.some((issue) => issue.type === 'parallel-fifths'));
  const warnings = daw.checkRanges(compiled);
  assert.ok(warnings.some((warning) => warning.type === 'out-of-range' && warning.part === 'B'));
});

test('mixer: pan law, eq, compressor, limiter', () => {
  const center = daw.equalPowerPan(0);
  approx(center.left, center.right, 1e-12);
  approx(center.left ** 2 + center.right ** 2, 1, 1e-12);
  const eq = new daw.ThreeBandEq(SR, { lowGainDb: 10, highGainDb: -10 });
  assert.ok(eq.magnitudeAt(120) > eq.magnitudeAt(9000));
  const loud = sine(440, 0.5, SR, 0.95);
  const compressor = new daw.Compressor(SR, { thresholdDb: -24, ratio: 6, makeupDb: 0 });
  const compressed = compressor.processBlock(Float32Array.from(loud));
  assert.ok(daw.rmsOf(compressed.slice(4000)) < daw.rmsOf(loud.slice(4000)) * 0.75);
  assert.ok(compressor.maxGainReductionDb < -3);
  const limiter = new daw.Limiter(SR, { ceiling: 0.7 });
  const limited = limiter.processStereo(sine(220, 0.3, SR, 1.6), sine(330, 0.3, SR, 1.4));
  assert.ok(daw.peakOf(limited.left) <= 0.7001);
  assert.ok(daw.peakOf(limited.right) <= 0.7001);
});

test('generated hall IR decays and reverb lengthens the tail', () => {
  const ir = daw.generateHallIr({ sampleRate: SR, durationSec: 1.0, rt60: 0.9, seed: 5 });
  assert.equal(ir.left.length, SR);
  assert.ok(ir.reflections.length >= 8);
  const head = daw.rmsOf(ir.left.slice(0, 1600));
  const tail = daw.rmsOf(ir.left.slice(12800));
  assert.ok(tail < head * 0.25, `head=${head} tail=${tail}`);
  assert.ok(Math.abs(daw.stereoCorrelation(ir.left, ir.right)) < 0.98);
  const reverb = new daw.ConvolutionReverb(SR, { ir, wetGain: 0.4 });
  const dry = sine(440, 0.2, SR, 0.5);
  const wet = reverb.processStereo(dry, dry);
  assert.ok(wet.left.length > dry.length);
  assert.ok(daw.rmsOf(wet.left.slice(dry.length + 800)) > 0.0005);
});

test('wav encode/decode roundtrip at 16, 24 and float32', () => {
  const left = sine(440, 0.1, SR, 0.6);
  const right = sine(660, 0.1, SR, 0.4);
  for (const bitDepth of [16, 24, 32]) {
    const bytes = daw.encodeWav({ left, right, sampleRate: SR, bitDepth });
    assert.equal(String.fromCharCode(...bytes.slice(0, 4)), 'RIFF');
    const decoded = daw.decodeWav(bytes);
    assert.equal(decoded.sampleRate, SR);
    assert.equal(decoded.channelCount, 2);
    assert.equal(decoded.bitDepth, bitDepth);
    assert.equal(decoded.frameCount, left.length);
    approx(decoded.left[100], left[100], bitDepth === 16 ? 0.001 : 0.0001, `wav ${bitDepth}`);
  }
  assert.throws(() => daw.decodeWav(new Uint8Array([1, 2, 3])), RangeError);
});

test('midi SMF roundtrip keeps notes, tempo and lyrics', () => {
  const score = daw.makeChordScore(
    [['C5', 'E4', 'G3', 'C3'], ['D5', 'F4', 'A3', 'D3']],
    { beatsPerChord: 2, bpm: 84, lyrics: ['a', 'men'] },
  );
  const choir = new daw.Choir({ sampleRate: SR, preset: 'madrigal' });
  const bytes = choir.exportMidi(score);
  assert.equal(String.fromCharCode(...bytes.slice(0, 4)), 'MThd');
  const parsed = daw.parseMidi(bytes);
  assert.equal(parsed.format, 1);
  assert.equal(parsed.trackCount, 5);
  approx(parsed.tempos[0].bpm, 84, 0.5, 'midi tempo');
  const soprano = parsed.tracks.find((track) => track.name === 'S');
  assert.equal(soprano.notes.length, 2);
  assert.equal(soprano.notes[0].midi, 72);
  assert.equal(soprano.lyrics[1].text, 'men');
  const vlq = daw.encodeVariableLengthQuantity(0x2000);
  assert.equal(daw.decodeVariableLengthQuantity(new Uint8Array(vlq), 0).value, 0x2000);
});

test('analysis: THD, centroid, pitch, stereo, loudness', () => {
  const pure = sine(440, 0.5, 22050, 0.8);
  const square = new Float32Array(11025);
  for (let i = 0; i < square.length; i++) {
    square[i] = Math.sign(Math.sin((2 * Math.PI * 220 * i) / 22050)) * 0.7;
  }
  assert.ok(daw.totalHarmonicDistortion(pure, 22050, 440).thdPercent < 2);
  assert.ok(daw.totalHarmonicDistortion(square, 22050, 220).thdPercent > 25);
  approx(daw.spectralCentroid(pure, 22050), 440, 30, 'centroid');
  approx(daw.estimateF0Autocorrelation(pure, 22050).f0, 440, 6, 'autocorr f0');
  approx(daw.stereoCorrelation(pure, pure), 1, 1e-6);
  assert.ok(daw.stereoWidth(pure, pure).widthRatio < 0.01);
  const lufs = daw.approximateLoudnessLufs(pure, pure, 22050);
  assert.ok(Number.isFinite(lufs) && lufs < 0 && lufs > -40);
  const stats = daw.basicStats(pure);
  approx(stats.rms, 0.8 / Math.SQRT2, 0.02, 'sine rms');
});

test('choir renders SATB stereo deterministically with hall', () => {
  const score = daw.makeChordScore(
    [['C5', 'E4', 'G3', 'C3'], ['B4', 'D4', 'G3', 'G2'], ['C5', 'E4', 'G3', 'C3']],
    { beatsPerChord: 2, bpm: 110, lyrics: ['a', 'men', 'a'] },
  );
  const options = {
    sampleRate: SR,
    preset: 'madrigal',
    seed: 7,
    hall: { durationSec: 0.7, rt60: 0.6, wetGain: 0.25 },
  };
  const first = new daw.Choir(options).render(score, { tailSec: 0.35 });
  const second = new daw.Choir(options).render(score, { tailSec: 0.35 });
  assert.equal(first.sections.length, 4);
  assert.ok(first.totalSingers >= 8);
  assert.ok(daw.rmsOf(first.left) > 0.02);
  assert.ok(daw.peakOf(first.left) <= 0.93);
  assert.ok(daw.peakOf(first.right) <= 0.93);
  assert.deepEqual([...first.left.slice(0, 400)], [...second.left.slice(0, 400)]);
  const balance = daw.balanceReport(first);
  approx(balance.reduce((sum, section) => sum + section.sharePercent, 0), 100, 0.01);
  const analysis = daw.analyzeStereo(first.left, first.right, SR);
  assert.ok(analysis.durationSec > 3);
  assert.ok(Number.isFinite(analysis.loudnessLufs));
});

test('choir presets, divisi sections and wav export', () => {
  const presets = daw.listPresets();
  assert.ok(presets.length >= 5);
  assert.ok(presets.find((preset) => preset.name === 'cathedral').totalSingers > presets.find((preset) => preset.name === 'madrigal').totalSingers);
  const choir = new daw.Choir({
    sampleRate: SR,
    preset: 'chamber',
    seed: 2,
    sections: { S: { count: 4, divisi: 2 }, A: { count: 2, divisi: 1 }, T: { count: 2, divisi: 1 }, B: { count: 2, divisi: 1 } },
    hall: { durationSec: 0.5, rt60: 0.45, wetGain: 0.15 },
  });
  const score = {
    bpm: 120,
    language: 'en',
    parts: {
      S: [{ beat: 0, durationBeats: 2, midi: [72, 69], lyric: 'holy' }],
      A: [{ beat: 0, durationBeats: 2, note: 'E4', lyric: 'holy' }],
      T: [{ beat: 0, durationBeats: 2, note: 'G3', lyric: 'holy' }],
      B: [{ beat: 0, durationBeats: 2, note: 'C3', lyric: 'holy' }],
    },
  };
  const rendered = choir.renderToWav(score, { tailSec: 0.25, bitDepth: 16 });
  assert.equal(rendered.sections.find((section) => section.part === 'S').divisi, 2);
  const decoded = daw.decodeWav(rendered.wav);
  assert.equal(decoded.channelCount, 2);
  assert.ok(daw.rmsOf(decoded.left) > 0.01);
  assert.throws(() => new daw.Choir({ preset: 'nope' }), RangeError);
});
