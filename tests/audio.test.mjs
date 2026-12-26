import test from 'node:test';
import assert from 'node:assert/strict';
import {
  midiToFreq, freqToMidi, parseNoteName, midiToName, scaleNotes,
  chordNotes, arpeggio, quantizeToScale, bpmToSecondsPerBeat,
  Oscillator, renderTone, makeWavetable, WavetableOscillator,
  UnisonOscillator, AdsrEnvelope, adsrValueAt, presetEnvelope,
  BiquadFilter, OnePoleFilter, StateVariableFilter, LadderFilter,
  SimpleDelay, SchroederReverb, Chorus, Compressor, Limiter,
  waveshape, fft, ifft, magnitudeSpectrum, dominantFrequency,
  analyzeBuffer, estimatePitchAutocorrelation, convolutionViaFft,
  encodeWavPcm16, encodeWavMono, encodeWavStereo, decodeWavPcm16,
  parseWavHeader, verifyWavPcm16, floatToInt16, int16ToFloat,
  PcSpeaker, renderBeep, freqToPitDivisor, pitDivisorToFreq,
  parseTempleSong, renderTempleSong, renderJingle,
  WavetableSynth, createSynthPreset, DrumSynth, renderFmNote,
  Mixer, LevelMeter, sumBuffers,
  Sequencer, TempoMap, StepSequencer, euclideanRhythm,
  parseMidiMessage, midiBytesForNoteOn,
  TrackerPattern, TrackerSong, demoTrackerSong, cellToString,
  peakOf, rmsOf, normalize, estimateFrequencyZcr, renderDemoWav,
} from '../src/audio/index.mjs';

const SR = 44100;
function approx(actual, expected, tol, msg) {
  assert.ok(Math.abs(actual - expected) <= tol,
    `${msg ?? ''} expected ${expected} +/- ${tol}, got ${actual}`);
}

test('midi frequency conversion A4=440 and octaves', () => {
  approx(midiToFreq(69), 440, 1e-9);
  approx(midiToFreq(81), 880, 1e-9);
  approx(midiToFreq(57), 220, 1e-9);
  approx(freqToMidi(440), 69, 1e-9);
  approx(midiToFreq(60), 261.625565, 1e-4);
});

test('note names parse and format round-trip', () => {
  assert.equal(parseNoteName('A4'), 69);
  assert.equal(parseNoteName('C4'), 60);
  assert.equal(parseNoteName('C#4'), 61);
  assert.equal(parseNoteName('Db4'), 61);
  assert.equal(midiToName(69), 'A4');
  assert.equal(midiToName(61, true), 'Db4');
  assert.throws(() => parseNoteName('H4'));
});

test('scales chords arpeggios quantize', () => {
  assert.deepEqual(scaleNotes(60, 'major'), [60, 62, 64, 65, 67, 69, 71, 72]);
  assert.deepEqual(chordNotes(60, 'major'), [60, 64, 67]);
  assert.deepEqual(chordNotes(60, 'major', 1), [64, 67, 72]);
  assert.deepEqual(arpeggio(60, 'minor', 'upDown'), [60, 63, 67, 63]);
  assert.equal(quantizeToScale(61, 60, 'major'), 60);
  approx(bpmToSecondsPerBeat(120), 0.5, 1e-12);
});

test('sine oscillator frequency via FFT and ZCR', () => {
  const buf = renderTone({ type: 'sine', frequency: 440, seconds: 0.5, sampleRate: SR });
  const dom = dominantFrequency(buf, SR, { size: 16384 });
  approx(dom.frequency, 440, 4, 'fft dominant');
  approx(estimateFrequencyZcr(buf, SR), 440, 12, 'zcr');
  assert.ok(peakOf(buf) > 0.98 && peakOf(buf) <= 1.0);
});

test('square saw triangle noise waveforms are bounded and distinct', () => {
  for (const type of ['square', 'sawtooth', 'triangle', 'pulse', 'noise', 'pink']) {
    const buf = renderTone({ type, frequency: 220, seconds: 0.2, sampleRate: SR, seed: 3 });
    assert.ok(peakOf(buf) <= 1.05, `${type} peak ${peakOf(buf)}`);
    assert.ok(rmsOf(buf) > 0.05, `${type} rms`);
  }
  const square = renderTone({ type: 'square', frequency: 110, seconds: 0.25, sampleRate: SR });
  const sine = renderTone({ type: 'sine', frequency: 110, seconds: 0.25, sampleRate: SR });
  assert.ok(rmsOf(square) > rmsOf(sine) * 1.15);
});

test('wavetable and unison oscillators render pitched tone', () => {
  const table = makeWavetable('sine', 2048);
  const osc = new WavetableOscillator(table, { frequency: 330, sampleRate: SR });
  const buf = osc.render(SR / 2);
  approx(dominantFrequency(buf, SR).frequency, 330, 6);
  const uni = new UnisonOscillator({ frequency: 220, sampleRate: SR, voices: 5 });
  const ubuf = uni.render(SR / 2);
  approx(dominantFrequency(ubuf, SR).frequency, 220, 8);
  assert.ok(rmsOf(ubuf) > 0.1);
});

test('ADSR envelope attack sustain release shape', () => {
  const env = new AdsrEnvelope({
    sampleRate: 1000, attack: 0.1, decay: 0.1, sustain: 0.6,
    release: 0.2, curve: 'linear',
  });
  env.noteOn(1);
  let peak = 0;
  for (let i = 0; i < 100; i++) peak = Math.max(peak, env.next());
  approx(peak, 1, 0.02, 'attack peak');
  for (let i = 0; i < 100; i++) env.next();
  approx(env.next(), 0.6, 0.02, 'sustain');
  env.noteOff();
  let last = 1;
  for (let i = 0; i < 250; i++) last = env.next();
  approx(last, 0, 1e-9, 'release end');
  assert.equal(env.isActive, false);
});

test('adsrValueAt analytic envelope', () => {
  const opts = { attack: 0.1, decay: 0.1, sustain: 0.5, release: 0.2, curve: 'linear' };
  approx(adsrValueAt(0.05, 1, opts), 0.5, 1e-9);
  approx(adsrValueAt(0.1, 1, opts), 1, 1e-9);
  approx(adsrValueAt(0.5, 1, opts), 0.5, 1e-9);
  approx(adsrValueAt(1.1, 1, opts), 0.25, 1e-9);
  approx(adsrValueAt(2, 1, opts), 0, 1e-9);
  const pluck = presetEnvelope('pluck', SR);
  assert.ok(pluck.attack < 0.01);
});

test('biquad lowpass attenuates high frequencies, highpass opposite', () => {
  const low = new BiquadFilter({ type: 'lowpass', frequency: 500, sampleRate: SR });
  assert.ok(low.magnitudeResponse(100) > 0.9);
  assert.ok(low.magnitudeResponse(8000) < 0.05);
  const high = new BiquadFilter({ type: 'highpass', frequency: 2000, sampleRate: SR });
  assert.ok(high.magnitudeResponse(100) < 0.05);
  assert.ok(high.magnitudeResponse(8000) > 0.9);
  const tone8k = renderTone({ type: 'sine', frequency: 8000, seconds: 0.2, sampleRate: SR });
  const filtered = new BiquadFilter({ type: 'lowpass', frequency: 500, sampleRate: SR })
    .process(tone8k);
  assert.ok(rmsOf(filtered.slice(4000)) < rmsOf(tone8k.slice(4000)) * 0.1);
});

test('other filters process without blowing up', () => {
  const input = renderTone({ type: 'sawtooth', frequency: 220, seconds: 0.2, sampleRate: SR });
  for (const filter of [
    new OnePoleFilter({ frequency: 800, sampleRate: SR }),
    new StateVariableFilter({ frequency: 900, resonance: 0.6, sampleRate: SR }),
    new LadderFilter({ frequency: 900, resonance: 0.5, sampleRate: SR }),
    new BiquadFilter({ type: 'peaking', frequency: 1000, gainDb: 6, sampleRate: SR }),
    new BiquadFilter({ type: 'notch', frequency: 1000, sampleRate: SR }),
  ]) {
    const out = filter.process(input);
    assert.ok(Number.isFinite(rmsOf(out)));
    assert.ok(peakOf(out) < 4);
  }
});

test('delay creates echo after delay time', () => {
  const input = new Float32Array(SR);
  input[0] = 1;
  const delay = new SimpleDelay({ sampleRate: SR, delayTime: 0.1, feedback: 0, mix: 0.5 });
  const out = delay.process(input);
  const echoIdx = Math.round(0.1 * SR);
  assert.ok(Math.abs(out[echoIdx]) > 0.3, `echo ${out[echoIdx]}`);
  assert.ok(Math.abs(out[echoIdx - 2000]) < 0.05);
});

test('reverb and chorus produce wet tail, bounded', () => {
  const input = new Float32Array(SR);
  input[0] = 0.9;
  const verb = new SchroederReverb({ sampleRate: SR, mix: 0.5, roomSize: 0.8 });
  const out = verb.process(input);
  const tailRms = rmsOf(out.slice(Math.round(0.2 * SR), Math.round(0.6 * SR)));
  assert.ok(tailRms > 0.0005, `reverb tail ${tailRms}`);
  assert.ok(peakOf(out) < 2);
  const tone = renderTone({ type: 'sine', frequency: 440, seconds: 0.3, sampleRate: SR });
  const chorused = new Chorus({ sampleRate: SR }).process(tone);
  assert.ok(rmsOf(chorused) > 0.1);
  assert.ok(peakOf(chorused) <= 1.01);
});

test('compressor and limiter and waveshape control peaks', () => {
  const loud = renderTone({ type: 'sine', frequency: 440, seconds: 0.3, sampleRate: SR, amplitude: 1 });
  const comp = new Compressor({ sampleRate: SR, thresholdDb: -20, ratio: 8 });
  const compressed = comp.process(loud);
  assert.ok(rmsOf(compressed.slice(4000)) < rmsOf(loud.slice(4000)) * 0.75);
  const limited = new Limiter({ ceiling: 0.5, sampleRate: SR }).process(
    Float32Array.from(loud, (x) => x * 3));
  assert.ok(peakOf(limited) <= 0.5001);
  const shaped = waveshape(loud, 'tanh', 3);
  assert.ok(peakOf(shaped) <= 1);
});

test('FFT of sine peaks at correct bin and IFFT round-trips', () => {
  const size = 1024;
  const input = new Float64Array(size);
  const bin = 32;
  for (let i = 0; i < size; i++) input[i] = Math.sin(2 * Math.PI * bin * i / size);
  const spec = fft(input);
  const mags = Array.from({ length: size / 2 }, (_, i) =>
    Math.hypot(spec.re[i], spec.im[i]));
  const peakBin = mags.indexOf(Math.max(...mags));
  assert.equal(peakBin, bin);
  const back = ifft(spec.re, spec.im);
  for (let i = 0; i < size; i += 97) approx(back.re[i], input[i], 1e-9);
  assert.throws(() => fft(new Float64Array(100)));
});

test('spectrum analysis centroid peaks autocorrelation convolution', () => {
  const buf = renderTone({ type: 'sine', frequency: 1000, seconds: 0.5, sampleRate: SR });
  const analysis = analyzeBuffer(buf, SR, { size: 8192 });
  approx(analysis.dominantFrequency, 1000, 10);
  assert.ok(analysis.centroid > 700 && analysis.centroid < 1400);
  assert.ok(analysis.peaks.length >= 1);
  const pitch = estimatePitchAutocorrelation(
    renderTone({ type: 'sawtooth', frequency: 196, seconds: 0.3, sampleRate: SR }), SR);
  approx(pitch.frequency, 196, 8);
  const conv = convolutionViaFft(new Float32Array([1, 0, 0]), new Float32Array([0.5, 0.25]));
  approx(conv[0], 0.5, 1e-6);
  approx(conv[1], 0.25, 1e-6);
  const mags = magnitudeSpectrum(buf, { size: 4096 });
  assert.equal(mags.length, 2049);
});

test('WAV PCM16 header fields and sample round-trip mono', () => {
  const samples = new Float32Array([0, 0.5, -0.5, 1, -1, 0.25]);
  const wav = encodeWavMono(samples, SR);
  assert.equal(wav.length, 44 + samples.length * 2);
  assert.equal(String.fromCharCode(...wav.slice(0, 4)), 'RIFF');
  assert.equal(String.fromCharCode(...wav.slice(8, 12)), 'WAVE');
  assert.equal(String.fromCharCode(...wav.slice(36, 40)), 'data');
  const header = parseWavHeader(wav);
  assert.equal(header.audioFormat, 1);
  assert.equal(header.numChannels, 1);
  assert.equal(header.sampleRate, SR);
  assert.equal(header.bitsPerSample, 16);
  assert.equal(header.blockAlign, 2);
  assert.equal(header.byteRate, SR * 2);
  assert.equal(header.frames, samples.length);
  assert.equal(header.dataSize, samples.length * 2);
  assert.equal(header.riffSize, wav.length - 8);
  const check = verifyWavPcm16(wav, { sampleRate: SR, numChannels: 1, frames: 6 });
  assert.equal(check.ok, true, check.errors.join(','));
  const decoded = decodeWavPcm16(wav);
  for (let i = 0; i < samples.length; i++) {
    approx(decoded.channels[0][i], samples[i], 1 / 32767);
  }
});

test('WAV stereo interleaving and int16 conversion edges', () => {
  const left = new Float32Array([1, 0, -1]);
  const right = new Float32Array([0, 0.5, -0.5]);
  const wav = encodeWavStereo(left, right, 22050);
  const header = parseWavHeader(wav);
  assert.equal(header.numChannels, 2);
  assert.equal(header.blockAlign, 4);
  assert.equal(header.byteRate, 22050 * 4);
  const decoded = decodeWavPcm16(wav);
  approx(decoded.channels[0][0], 1, 1e-4);
  approx(decoded.channels[1][1], 0.5, 1e-4);
  approx(decoded.channels[0][2], -1, 1e-4);
  assert.equal(floatToInt16(1), 32767);
  assert.equal(floatToInt16(-1), -32768);
  assert.equal(floatToInt16(2), 32767);
  approx(int16ToFloat(32767), 1, 1e-9);
  approx(int16ToFloat(-32768), -1, 1e-9);
  const bad = Uint8Array.from(wav);
  bad[0] = 88;
  assert.equal(verifyWavPcm16(bad).ok, false);
});

test('PC speaker PIT divisor quantization and beep pitch', () => {
  const divisor = freqToPitDivisor(440);
  approx(pitDivisorToFreq(divisor), 440, 1);
  const beep = renderBeep(440, 0.4, { sampleRate: SR, volume: 0.4 });
  assert.equal(beep.length, Math.round(0.4 * SR));
  approx(estimateFrequencyZcr(beep, SR), 440, 10);
  assert.ok(peakOf(beep) <= 0.4001);
  const speaker = new PcSpeaker({ sampleRate: SR });
  speaker.noteName('A4', 0.1).rest(0.05).noteName('C5', 0.1);
  const seq = speaker.renderAll(0);
  assert.ok(seq.length > Math.round(0.24 * SR));
  assert.ok(rmsOf(seq) > 0.05);
});

test('temple song parsing and jingle render', () => {
  const events = parseTempleSong('o4 C4 E4 G2 R4', { bpm: 120 });
  assert.equal(events.length, 4);
  assert.equal(events[0].midi, 60);
  assert.equal(events[3].type, 'rest');
  approx(events[2].duration, 1, 1e-9);
  const rendered = renderTempleSong('C E G', { bpm: 180, sampleRate: SR });
  assert.ok(rmsOf(rendered) > 0.03);
  const jingle = renderJingle('sataAndagi', { sampleRate: SR });
  assert.ok(jingle.length > SR / 2);
  assert.ok(peakOf(jingle) > 0.1);
});

test('wavetable synth note and chord pitch polyphony', () => {
  const synth = createSynthPreset('chipSquare', { sampleRate: SR });
  const note = synth.renderNote(69, 0.4, { velocity: 110 });
  approx(dominantFrequency(note.slice(2000, 2000 + 16384), SR, { size: 16384 }).frequency, 440, 8);
  const synth2 = new WavetableSynth({ sampleRate: SR, waveform: 'sine' });
  const chord = synth2.renderChord([60, 64, 67], 0.4);
  assert.ok(rmsOf(chord) > 0.05);
  const analysis = analyzeBuffer(chord.slice(0, 16384), SR, { size: 16384 });
  assert.ok(analysis.peaks.some((p) => Math.abs(p.frequency - 261.6) < 12));
});

test('drum synth and FM note produce decaying pitched/noisy hits', () => {
  const drums = new DrumSynth({ sampleRate: SR });
  for (const hit of [drums.kick(), drums.snare(), drums.hat(), drums.clap(), drums.tom(100)]) {
    assert.ok(hit.length > 1000);
    assert.ok(peakOf(hit) > 0.15);
    assert.ok(peakOf(hit) < 1.6);
  }
  const kick = drums.kick();
  assert.ok(rmsOf(kick.slice(0, 4000)) > rmsOf(kick.slice(-4000)) * 2);
  const fm = renderFmNote(69, 0.4, { sampleRate: SR });
  assert.ok(rmsOf(fm) > 0.02);
});

test('mixer gain pan mute solo sends limiter metering', () => {
  const mixer = new Mixer({ sampleRate: SR });
  mixer.addChannel('lead', { gainDb: 0, pan: -1 });
  mixer.addChannel('bass', { gainDb: -6, pan: 1 });
  const tone = renderTone({ type: 'sine', frequency: 440, seconds: 0.1, sampleRate: SR });
  const { left, right } = mixer.mix({ lead: tone, bass: tone });
  assert.ok(rmsOf(left) > rmsOf(right));
  mixer.getChannel('lead').muted = true;
  const muted = mixer.mix({ lead: tone, bass: tone });
  assert.ok(rmsOf(muted.left) < rmsOf(left) * 0.4);
  const meter = new LevelMeter({ sampleRate: SR });
  const reading = meter.push(tone);
  approx(reading.peak, 1, 0.02);
  assert.ok(reading.rmsDb < -2 && reading.rmsDb > -5);
  assert.equal(sumBuffers([tone, tone]).length, tone.length);
});

test('sequencer tempo map swing schedule render', () => {
  const tempo = new TempoMap(120);
  approx(tempo.beatToSeconds(4), 2, 1e-9);
  tempo.setTempoAtBeat(4, 60);
  approx(tempo.beatToSeconds(6), 4, 1e-9);
  approx(tempo.secondsToBeat(4), 6, 1e-9);
  const seq = new Sequencer({ bpm: 120, sampleRate: SR, swing: 0.5 });
  seq.addNotes(['C4', 'E4', 'G4', 'C5'], 0, 0.5);
  const schedule = seq.schedule();
  assert.equal(schedule.length, 4);
  assert.ok(schedule[1].startSeconds > 0.25);
  const rendered = seq.render({ waveform: 'triangle' }, { tailSeconds: 0.2 });
  assert.ok(rendered.length > SR);
  assert.ok(rmsOf(rendered) > 0.01);
  seq.transpose(12);
  assert.equal(seq.events[0].midi, 72);
});

test('step sequencer euclidean rhythm and midi bytes', () => {
  assert.deepEqual(euclideanRhythm(3, 8), [0, 0, 1, 0, 0, 1, 0, 1]);
  assert.equal(euclideanRhythm(5, 16).reduce((a, b) => a + b, 0), 5);
  const steps = new StepSequencer({ steps: 16, bpm: 128, sampleRate: SR });
  steps.setTrack('kick', euclideanRhythm(4, 16));
  steps.setTrack('hat', euclideanRhythm(8, 16, 2));
  const drums = steps.renderDrums(1);
  assert.ok(rmsOf(drums) > 0.01);
  const bytes = midiBytesForNoteOn(2, 69, 100);
  assert.deepEqual([...bytes], [0x92, 69, 100]);
  const parsed = parseMidiMessage(bytes);
  assert.equal(parsed.type, 'noteOn');
  assert.equal(parsed.midi, 69);
});

test('tracker pattern song render and text view', () => {
  const pattern = new TrackerPattern(16, 2);
  pattern.setNoteSequence(0, ['C5', 'E5', 'G5', 'C6'], 0, 4, { instrument: 0 });
  pattern.setDrumPattern(1, 'k...k...k...k...'.split(''), { k: 4 });
  assert.equal(cellToString(pattern.getCell(0, 0)), 'C-5');
  assert.ok(pattern.toText().includes('C-5'));
  const song = new TrackerSong({
    sampleRate: SR, bpm: 140, patterns: [pattern], order: [0, 0], channels: 2,
  });
  approx(song.durationSeconds(), 32 * 60 / 140 / 4, 1e-9);
  const rendered = song.render();
  assert.ok(rmsOf(rendered) > 0.01);
  assert.ok(peakOf(rendered) <= 0.99);
  const demo = demoTrackerSong(SR).render();
  assert.ok(rmsOf(demo) > 0.01);
});

test('normalize and demo wav export verify', () => {
  const quiet = Float32Array.from([0.1, -0.2, 0.05]);
  approx(peakOf(normalize(quiet, 0.9)), 0.9, 1e-6);
  const wav = renderDemoWav({ sampleRate: SR });
  const check = verifyWavPcm16(wav, { sampleRate: SR, numChannels: 2 });
  assert.equal(check.ok, true, check.errors.join(','));
  assert.ok(check.header.frames > SR / 2);
  const osc = new Oscillator({ type: 'sine', frequency: 440, sampleRate: SR });
  osc.setFrequency(880, 0.1);
  const glide = osc.render(Math.round(0.2 * SR));
  assert.ok(rmsOf(glide) > 0.4);
});
