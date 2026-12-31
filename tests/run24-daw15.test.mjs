import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildKeyboard,
  countBlackKeys,
  countWhiteKeys,
  freqForMidi,
  inharmonicityB,
  listTemperaments,
  noteName,
  parseNoteName,
  partialFrequency,
  stringSpec,
  tuningTable,
  wolfIntervalCheck,
} from '../src/daw15/temperament.mjs';
import {
  VELOCITY_LAYERS,
  applyVelocityCurve,
  chordVelocitySpread,
  dynamicToVelocity,
  hammerParams,
  layerForVelocity,
  KeyboardAction,
} from '../src/daw15/hammer.mjs';
import {
  ModalString,
  Soundboard,
  computePartialTable,
  stringTensionTotal,
} from '../src/daw15/strings.mjs';
import {
  PedalState,
  SympatheticResonance,
  autoPedalEvents,
  damperDecaySeconds,
  halfPedalLift,
  sympatheticCoupling,
  sympatheticPartners,
} from '../src/daw15/pedals.mjs';
import { VoicePool, panForMidi } from '../src/daw15/voice.mjs';
import {
  TempoMap,
  arpeggiate,
  buildChord,
  buildScale,
  compileScore,
  expandOrnament,
  parseDuration,
  parseScoreText,
  quantizeEvents,
} from '../src/daw15/score.mjs';
import {
  decodeSMF,
  decodeVarLen,
  encodeVarLen,
  midiFileSummary,
  notesToSMF,
  pitchBendToSemitones,
  semitonesToPitchBend,
  smfToNotes,
} from '../src/daw15/midi.mjs';
import {
  Biquad,
  Compressor,
  Limiter,
  Mixer,
  ParametricEq,
  monoCompatibility,
  stereoWidth,
} from '../src/daw15/mixer.mjs';
import {
  Convolver,
  HallReverb,
  convolveDirect,
  convolveFft,
  earlyReflectionTaps,
  fft,
  generateHallIr,
} from '../src/daw15/reverb.mjs';
import {
  analyseBuffer,
  estimatePitch,
  estimateRt60,
  findPeaks,
  harmonicLevels,
  spectrum,
  totalHarmonicDistortion,
} from '../src/daw15/analysis.mjs';
import {
  decodeWav,
  encodeWav,
  normalizeStereo,
  resampleSinc,
  trimSilence,
  wavInfo,
} from '../src/daw15/wav.mjs';
import {
  deserializePreset,
  getPreset,
  listPresets,
  mergePreset,
  mutatePreset,
  presetDifference,
  serializePreset,
  validatePreset,
} from '../src/daw15/presets.mjs';
import { createPiano, renderDemo } from '../src/daw15/piano.mjs';

const SR = 22050;

function sine(freq, seconds, amp = 0.5, sr = SR) {
  const n = Math.round(seconds * sr);
  return Float32Array.from(
    { length: n },
    (_, i) => amp * Math.sin(2 * Math.PI * freq * i / sr),
  );
}

function rms(buffer) {
  let sum = 0;
  for (const value of buffer) {
    sum += value * value;
  }
  return Math.sqrt(sum / buffer.length);
}

test('keyboard has 88 keys, 52 white and 36 black', () => {
  const keys = buildKeyboard();
  assert.equal(keys.length, 88);
  assert.equal(keys[0].name, 'A0');
  assert.equal(keys[87].name, 'C8');
  assert.equal(countWhiteKeys(), 52);
  assert.equal(countBlackKeys(), 36);
  assert.equal(parseNoteName('C4'), 60);
  assert.equal(parseNoteName('Bb3'), 58);
  assert.equal(parseNoteName('F#5'), 78);
  assert.equal(noteName(69), 'A4');
});

test('equal temperament and A4 reference', () => {
  assert.ok(Math.abs(freqForMidi(69) - 440) < 1e-9);
  assert.ok(Math.abs(freqForMidi(60) - 261.6256) < 0.001);
  assert.ok(Math.abs(freqForMidi(69, { a4: 415.3 }) - 415.3) < 1e-9);
  assert.ok(Math.abs(freqForMidi(81) / freqForMidi(69) - 2) < 1e-9);
});

test('historical temperaments differ and meantone has a wolf fifth', () => {
  assert.ok(listTemperaments().length >= 8);
  const equalE = freqForMidi(64, { temperament: 'equal' });
  const meantoneE = freqForMidi(64, { temperament: 'meantoneQuarter' });
  assert.ok(meantoneE < equalE);
  const wolves = wolfIntervalCheck('meantoneQuarter').filter((row) => row.isWolf);
  assert.ok(wolves.length >= 1);
  const equalWolves = wolfIntervalCheck('equal').filter((row) => row.isWolf);
  assert.equal(equalWolves.length, 0);
});

test('stretch tuning sharpens treble and flattens bass', () => {
  const low = freqForMidi(28, { stretch: 1 });
  const lowEqual = freqForMidi(28, { stretch: 0 });
  const high = freqForMidi(100, { stretch: 1 });
  const highEqual = freqForMidi(100, { stretch: 0 });
  assert.ok(low < lowEqual);
  assert.ok(high > highEqual);
});

test('inharmonicity stretches partials, strongest in bass', () => {
  const bBass = inharmonicityB(28);
  const bMid = inharmonicityB(60);
  assert.ok(bBass > bMid * 3);
  const f8 = partialFrequency(100, 8, bBass);
  assert.ok(f8 > 800);
  assert.ok(partialFrequency(440, 1, bMid) > 440);
  const table = tuningTable({ stretch: 0.8 });
  assert.equal(table.length, 88);
  assert.ok(table[0].wound);
  assert.equal(table[87].stringsPerNote, 3);
});

test('string scaling: wound bass, trichord treble, total tension plausible', () => {
  assert.ok(stringSpec(24).wound);
  assert.equal(stringSpec(24).stringsPerNote, 1);
  assert.equal(stringSpec(72).stringsPerNote, 3);
  assert.ok(stringSpec(36).speakingLength > stringSpec(72).speakingLength);
  const total = stringTensionTotal();
  assert.ok(total > 90000 && total < 260000, `tension ${total}`);
});

test('velocity layers cover 1..127 without gaps', () => {
  assert.equal(VELOCITY_LAYERS.length, 16);
  for (let velocity = 1; velocity <= 127; velocity++) {
    const layer = layerForVelocity(velocity);
    assert.ok(velocity >= layer.min && velocity <= layer.max);
  }
  assert.equal(layerForVelocity(127).name, 'sfz');
  assert.ok(layerForVelocity(120).brightness > layerForVelocity(20).brightness);
});

test('velocity curves and dynamics', () => {
  assert.equal(applyVelocityCurve(64, 'linear'), 64);
  assert.ok(applyVelocityCurve(64, 'soft') > 64);
  assert.ok(applyVelocityCurve(64, 'hard') < 64);
  assert.equal(dynamicToVelocity('mf'), 72);
  assert.ok(dynamicToVelocity('fff') > dynamicToVelocity('pp'));
  assert.throws(() => dynamicToVelocity('loud'), RangeError);
});

test('hammer felt: loud is brighter with shorter contact', () => {
  const soft = hammerParams(60, 24);
  const loud = hammerParams(60, 120);
  assert.ok(loud.brightness > soft.brightness);
  assert.ok(loud.contactMs < soft.contactMs);
  assert.ok(loud.spectralRollOffHz > soft.spectralRollOffHz);
  assert.ok(hammerParams(28, 80).massGrams > hammerParams(100, 80).massGrams);
});

test('key action tracks repetition and held notes', () => {
  const action = new KeyboardAction();
  action.press(60, 90, 0);
  assert.ok(action.isHeld(60));
  action.release(60, 0.3);
  const again = action.press(60, 90, 0.36);
  assert.ok(again.isRepetition);
  assert.deepEqual(action.heldNotes(), [60]);
  action.releaseAll(0.6);
  assert.deepEqual(action.heldNotes(), []);
});

test('chord voicing spreads velocity toward melody', () => {
  const spread = chordVelocitySpread([48, 55, 60, 64], 80, 'melodyTop');
  assert.ok(spread[3].velocity > spread[0].velocity);
  const bass = chordVelocitySpread([48, 55, 60, 64], 80, 'bassHeavy');
  assert.ok(bass[0].velocity > bass[3].velocity);
});

test('partial table is inharmonic and velocity-brightened', () => {
  const soft = computePartialTable(45, 30, { sampleRate: SR });
  const loud = computePartialTable(45, 120, { sampleRate: SR });
  assert.ok(soft.length > 12);
  assert.ok(soft[7].centsSharp > 0);
  const softHigh = soft[10].amplitude;
  const loudHigh = loud[10].amplitude;
  assert.ok(loudHigh > softHigh, `${loudHigh} vs ${softHigh}`);
  for (const row of loud) {
    assert.ok(row.freq < SR * 0.49);
  }
});

test('modal string rings, decays, and damper stops it', () => {
  const string = new ModalString(60, { sampleRate: SR });
  string.strike(96);
  const first = string.renderSeconds(0.25);
  assert.ok(rms(first) > 0.01);
  const later = string.renderSeconds(1.5);
  assert.ok(rms(later.slice(-4000)) < rms(first));
  const damped = new ModalString(60, { sampleRate: SR });
  damped.strike(96);
  damped.renderSeconds(0.1);
  damped.setDamperLift(0);
  const tail = damped.renderSeconds(0.6);
  assert.ok(rms(tail.slice(-3000)) < 0.002);
});

test('bass string has longer decay than treble string', () => {
  const bass = new ModalString(33, { sampleRate: SR });
  bass.strike(90);
  bass.renderSeconds(0.4);
  const bassLevel = bass.level();
  const treble = new ModalString(96, { sampleRate: SR });
  treble.strike(90);
  treble.renderSeconds(0.4);
  assert.ok(bassLevel > treble.level());
});

test('soundboard adds resonant colour without blowing up', () => {
  const board = new Soundboard({ sampleRate: SR });
  const buffer = sine(196, 0.3, 0.3);
  const before = rms(buffer);
  board.process(buffer);
  assert.ok(Number.isFinite(rms(buffer)));
  assert.ok(rms(buffer) > before * 0.8);
  assert.equal(board.modeTable().length, 12);
});

test('half-pedaling maps travel to damper lift and decay', () => {
  assert.equal(halfPedalLift(0), 0);
  assert.equal(halfPedalLift(0.05), 0);
  assert.equal(halfPedalLift(1), 1);
  const half = halfPedalLift(0.55);
  assert.ok(half > 0.2 && half < 0.8);
  assert.ok(damperDecaySeconds(0, 60) < damperDecaySeconds(0.5, 60));
  assert.ok(damperDecaySeconds(0.5, 60) < damperDecaySeconds(1, 60));
});

test('sostenuto captures only notes held when pressed', () => {
  const pedals = new PedalState();
  pedals.setPedal('sostenuto', 1, [48, 55, 60]);
  assert.equal(pedals.damperLiftFor(48, false), 1);
  assert.equal(pedals.damperLiftFor(62, false), 0);
  pedals.setPedal('sustain', 1);
  assert.equal(pedals.damperLiftFor(62, false), 1);
  pedals.setPedal('sostenuto', 0);
  pedals.setPedal('sustain', 0);
  assert.equal(pedals.damperLiftFor(48, false), 0);
  assert.equal(pedals.damperLiftFor(96, false), 1);
});

test('pedal CC numbers route correctly', () => {
  const pedals = new PedalState();
  pedals.setFromCc(64, 127);
  assert.ok(pedals.isSustainDown());
  pedals.setFromCc(67, 100);
  assert.ok(pedals.isSoftDown());
  assert.equal(pedals.setFromCc(1, 64), null);
});

test('sympathetic coupling favours octaves and fifths', () => {
  const octave = sympatheticCoupling(48, 60);
  const fifth = sympatheticCoupling(48, 55);
  const unrelated = sympatheticCoupling(48, 61);
  assert.ok(octave > unrelated * 2, `${octave} vs ${unrelated}`);
  assert.ok(fifth > unrelated);
  assert.equal(sympatheticCoupling(60, 60), 0);
  const partners = sympatheticPartners(48, 0.05);
  assert.ok(partners.some((partner) => partner.midi === 60));
});

test('sympathetic resonance rings only with dampers up', () => {
  const resonance = new SympatheticResonance({ sampleRate: SR, amount: 0.8 });
  const pedals = new PedalState();
  resonance.updateLifts(pedals, new Set());
  resonance.exciteFromNote(48, 110);
  const dry = new Float32Array(4096);
  const dryR = new Float32Array(4096);
  resonance.processStereo(dry, dryR);
  assert.ok(rms(dry) < 0.0005);
  pedals.setPedal('sustain', 1);
  resonance.updateLifts(pedals, new Set());
  const excited = resonance.exciteFromNote(48, 110);
  assert.ok(excited > 3);
  const wet = new Float32Array(8192);
  const wetR = new Float32Array(8192);
  resonance.processStereo(wet, wetR);
  assert.ok(rms(wet) > 0.0004);
  assert.ok(resonance.ringingNotes().length > 0);
});

test('auto-pedal changes on harmony shift', () => {
  const notes = [
    { midi: 60, time: 0, duration: 0.5 },
    { midi: 64, time: 0.1, duration: 0.5 },
    { midi: 67, time: 0.2, duration: 0.5 },
    { midi: 71, time: 0.3, duration: 0.5 },
    { midi: 62, time: 0.4, duration: 0.5 },
    { midi: 66, time: 1.0, duration: 0.5 },
  ];
  const events = autoPedalEvents(notes, { changeThreshold: 5 });
  assert.ok(events.length >= 3);
  assert.equal(events[0].value, 1);
  assert.equal(events[events.length - 1].value, 0);
});

test('voice pool allocates, pans by register and steals', () => {
  assert.ok(panForMidi(28) < 0);
  assert.ok(panForMidi(100) > 0);
  const pool = new VoicePool({ sampleRate: SR, maxVoices: 4 });
  for (const midi of [48, 52, 55, 60]) {
    pool.noteOn(midi, 90);
  }
  assert.equal(pool.activeCount(), 4);
  pool.noteOff(48);
  pool.noteOn(64, 90);
  assert.ok(pool.stats().stealCount >= 1);
  const left = new Float32Array(4096);
  const right = new Float32Array(4096);
  pool.processStereo(left, right);
  assert.ok(rms(left) > 0.003);
  assert.ok(rms(right) > 0.003);
});

test('durations, chords and scales', () => {
  assert.equal(parseDuration('q'), 1);
  assert.equal(parseDuration('h.'), 3);
  assert.equal(parseDuration('e'), 0.5);
  assert.deepEqual(buildChord(60, 'major'), [60, 64, 67]);
  assert.deepEqual(buildChord(60, 'major', 1), [64, 67, 72]);
  assert.deepEqual(buildChord(57, 'minor7'), [57, 60, 64, 67]);
  const scale = buildScale(60, 'major', 1);
  assert.deepEqual(scale, [60, 62, 64, 65, 67, 69, 71, 72]);
  assert.equal(buildScale(60, 'majorPentatonic').length, 6);
});

test('tempo map integrates ritardando', () => {
  const steady = new TempoMap([{ beat: 0, bpm: 120 }]);
  assert.ok(Math.abs(steady.secondsAtBeat(4) - 2) < 1e-9);
  const rit = new TempoMap([
    { beat: 0, bpm: 120 },
    { beat: 4, bpm: 60 },
  ]);
  const seconds = rit.secondsAtBeat(4);
  assert.ok(seconds > 2 && seconds < 4, `${seconds}`);
  assert.ok(Math.abs(rit.bpmAtBeat(2) - 90) < 1e-9);
});

test('ornaments expand into timed notes', () => {
  const base = { midi: 64, beat: 2, durationBeats: 1, velocity: 80 };
  assert.equal(expandOrnament({ ...base, ornament: 'mordent' }).length, 3);
  assert.equal(expandOrnament({ ...base, ornament: 'turn' }).length, 4);
  const trill = expandOrnament({ ...base, ornament: 'trill' });
  assert.ok(trill.length >= 8);
  assert.ok(trill.every((note) => note.beat >= 2 && note.beat < 3));
  const grace = expandOrnament({ ...base, ornament: 'grace' });
  assert.ok(grace[0].beat < 2);
});

test('arpeggiator patterns and alberti bass', () => {
  const up = arpeggiate([60, 64, 67], { pattern: 'up', repeats: 2 });
  assert.equal(up.length, 6);
  assert.equal(up[0].midi, 60);
  const alberti = arpeggiate([48, 55, 60], { pattern: 'alberti' });
  assert.deepEqual(alberti.map((note) => note.midi), [48, 60, 55, 60]);
  const down = arpeggiate([60, 64, 67], { pattern: 'down' });
  assert.equal(down[0].midi, 67);
});

test('score compiler: chords, dynamics, swing, hairpins', () => {
  const compiled = compileScore({
    tempo: 120,
    tracks: [{
      notes: [
        { chord: { root: 'C3', type: 'major' }, beat: 0, durationBeats: 2, velocity: 80 },
        { note: 'E4', beat: 2, durationBeats: 0.5, dynamic: 'ff' },
        { note: 'G4', beat: 2.5, durationBeats: 0.5, articulation: 'staccato' },
      ],
    }],
    pedals: [{ beat: 0, value: 1 }, { beat: 3, value: 0 }],
  });
  assert.equal(compiled.noteCount, 5);
  assert.ok(Math.abs(compiled.durationSeconds - 1.5) < 0.01);
  const staccato = compiled.events.find((event) => event.midi === 67);
  assert.ok(staccato.duration < 0.2);
  const swung = compileScore({
    tempo: 120,
    swing: 1,
    tracks: [{ notes: [{ midi: 60, beat: 0.5, durationBeats: 0.5, velocity: 80 }] }],
  });
  assert.ok(swung.events[0].time > 0.25);
});

test('score text DSL parses notes, chords, rests, ties, pedals', () => {
  const score = parseScoreText('@mf ped:down C4:q [E4,G4]:h r:q D4:q~ D4:q ped:up');
  const compiled = compileScore(score);
  assert.equal(compiled.noteCount, 4);
  const tied = compiled.events.find((event) => event.midi === 62);
  assert.ok(Math.abs(tied.duration - 2 * 60 / 96) < 0.02);
  assert.equal(compiled.events.filter((event) => event.type === 'pedal').length, 2);
  const quantized = quantizeEvents([{ beat: 0.31 }, { beat: 0.9 }], 0.25, 1);
  assert.equal(quantized[0].beat, 0.25);
  assert.equal(quantized[1].beat, 1);
});

test('MIDI varlen roundtrip', () => {
  for (const value of [0, 1, 127, 128, 480, 8192, 0x0fffffff]) {
    const encoded = encodeVarLen(value);
    const decoded = decodeVarLen(new Uint8Array(encoded), 0);
    assert.equal(decoded.value, value);
    assert.equal(decoded.nextOffset, encoded.length);
  }
});

test('SMF export/import roundtrip with pedals and tempo', () => {
  const bytes = notesToSMF(
    [
      { midi: 48, beat: 0, durationBeats: 2, velocity: 92 },
      { midi: 60, beat: 0, durationBeats: 1, velocity: 80 },
      { midi: 64, beat: 1, durationBeats: 1, velocity: 84 },
      { midi: 67, beat: 2, durationBeats: 2, velocity: 88 },
    ],
    {
      bpm: 100,
      pedals: [
        { beat: 0, value: 1 },
        { beat: 2, value: 0.55 },
        { beat: 4, value: 0 },
      ],
    },
  );
  assert.equal(String.fromCharCode(...bytes.slice(0, 4)), 'MThd');
  const smf = decodeSMF(bytes);
  const summary = midiFileSummary(smf);
  assert.equal(summary.noteCount, 4);
  assert.equal(summary.pedalEvents, 3);
  const { notes, pedals, durationSeconds } = smfToNotes(smf);
  assert.equal(notes[0].midi, 48);
  assert.ok(Math.abs(notes[0].duration - 1.2) < 0.01);
  assert.ok(Math.abs(pedals[1].value - 0.55) < 0.01);
  assert.ok(durationSeconds > 2.3);
  assert.throws(() => decodeSMF(new Uint8Array([1, 2, 3])), RangeError);
});

test('pitch bend conversion', () => {
  assert.equal(pitchBendToSemitones(8192), 0);
  assert.ok(Math.abs(pitchBendToSemitones(16383) - 2) < 0.01);
  assert.equal(semitonesToPitchBend(0), 8192);
});

test('biquad lowpass attenuates highs, peaking boosts centre', () => {
  const lowpass = new Biquad(SR, 'lowpass', 500, 0.707);
  assert.ok(lowpass.magnitudeAt(100) > 0.9);
  assert.ok(lowpass.magnitudeAt(8000) < 0.05);
  const peak = new Biquad(SR, 'peaking', 1000, 1, 12);
  assert.ok(peak.magnitudeAt(1000) > 3);
  assert.ok(peak.magnitudeAt(100) < 1.3);
  const eq = new ParametricEq(SR);
  eq.setBand(3, { gainDb: 6 });
  assert.ok(eq.responseDbAt(2400) > 4);
});

test('compressor reduces loud signal, limiter holds ceiling', () => {
  const left = sine(440, 0.5, 0.95);
  const right = sine(440, 0.5, 0.95);
  const before = rms(left);
  const compressor = new Compressor(SR, {
    thresholdDb: -18,
    ratio: 6,
    makeupDb: 0,
  });
  compressor.processStereo(left, right);
  assert.ok(rms(left) < before * 0.55, `${rms(left)} vs ${before}`);
  assert.ok(compressor.gainReductionDb < -4);
  const hotL = sine(220, 0.3, 1.8);
  const hotR = sine(220, 0.3, 1.8);
  const limiter = new Limiter(SR, { ceilingDb: -1, lookaheadSeconds: 0 });
  limiter.processStereo(hotL, hotR);
  const peak = Math.max(...hotL.map((value) => Math.abs(value)));
  assert.ok(peak <= Math.pow(10, -1 / 20) * 1.001, `peak ${peak}`);
});

test('stereo width and mono compatibility', () => {
  const left = sine(440, 0.2, 0.5);
  const right = sine(440, 0.2, 0.5);
  assert.ok(monoCompatibility(left, right) > 0.99);
  const wideL = sine(440, 0.2, 0.5);
  const wideR = sine(440, 0.2, -0.5);
  stereoWidth(wideL, wideR, 0);
  assert.ok(rms(wideL) < 0.01);
});

test('mixer master chain meters and limits', () => {
  const mixer = new Mixer(SR, {});
  const left = sine(330, 0.4, 0.8);
  const right = sine(330, 0.4, 0.8);
  const meters = mixer.processMaster(left, right);
  assert.ok(meters.peak <= 0.92);
  assert.ok(meters.rms > 0.05);
  const strip = mixer.addChannel('piano', { gainDb: -6, pan: -0.5 });
  const mixL = new Float32Array(2048);
  const mixR = new Float32Array(2048);
  const sendL = new Float32Array(2048);
  const sendR = new Float32Array(2048);
  strip.processInto(sine(440, 2048 / SR, 0.5), sine(440, 2048 / SR, 0.5),
    mixL, mixR, sendL, sendR);
  assert.ok(rms(mixL) > rms(mixR));
  assert.ok(rms(sendL) > 0);
});

test('FFT of a sine peaks at the right bin', () => {
  const size = 1024;
  const real = new Float64Array(size);
  const imag = new Float64Array(size);
  for (let i = 0; i < size; i++) {
    real[i] = Math.sin(2 * Math.PI * 32 * i / size);
  }
  fft(real, imag, false);
  let bestBin = 0;
  let bestMag = 0;
  for (let i = 0; i < size / 2; i++) {
    const mag = Math.hypot(real[i], imag[i]);
    if (mag > bestMag) {
      bestMag = mag;
      bestBin = i;
    }
  }
  assert.equal(bestBin, 32);
  fft(real, imag, true);
  assert.ok(Math.abs(real[10] - Math.sin(2 * Math.PI * 32 * 10 / size)) < 1e-9);
});

test('FFT convolution matches direct convolution', () => {
  const signal = Float32Array.from({ length: 96 }, (_, i) => Math.sin(i * 0.31));
  const impulse = Float32Array.from({ length: 23 }, (_, i) => Math.exp(-i / 6));
  const direct = convolveDirect(signal, impulse);
  const fast = convolveFft(signal, impulse);
  assert.equal(fast.length, direct.length);
  for (let i = 0; i < direct.length; i++) {
    assert.ok(Math.abs(direct[i] - fast[i]) < 1e-5);
  }
});

test('partitioned streaming convolver matches direct', () => {
  const signal = Float32Array.from({ length: 256 }, (_, i) => Math.sin(i * 0.17) * Math.exp(-i / 180));
  const impulse = Float32Array.from({ length: 100 }, (_, i) => Math.exp(-i / 22) * Math.cos(i * 0.4));
  const direct = convolveDirect(signal, impulse);
  const convolver = new Convolver(impulse, 32);
  const out = new Float32Array(256);
  for (let offset = 0; offset < 256; offset += 32) {
    const block = new Float32Array(32);
    convolver.processBlock(signal.subarray(offset, offset + 32), block, 32);
    out.set(block, offset);
  }
  for (let i = 0; i < 256; i++) {
    assert.ok(Math.abs(out[i] - direct[i]) < 1e-5, `sample ${i}`);
  }
});

test('hall IR decays, has early taps and stereo decorrelation', () => {
  const ir = generateHallIr({ sampleRate: SR, preset: 'recital', seed: 7 });
  assert.ok(ir.left.length > SR);
  const early = rms(ir.left.slice(0, 4000));
  const late = rms(ir.left.slice(-4000));
  assert.ok(early > late * 2);
  assert.ok(ir.taps.length >= 10);
  assert.ok(earlyReflectionTaps(20, SR).every((tap) => tap.delaySeconds > 0));
  let difference = 0;
  for (let i = 0; i < 4000; i++) {
    difference += Math.abs(ir.left[i] - ir.right[i]);
  }
  assert.ok(difference > 0.01);
});

test('hall reverb adds a tail after the dry signal ends', () => {
  const reverb = new HallReverb({
    sampleRate: SR,
    preset: 'chamber',
    wet: 0.5,
    dry: 1,
    durationSeconds: 0.9,
    blockSize: 512,
  });
  const left = new Float32Array(SR);
  const right = new Float32Array(SR);
  left[0] = 0.9;
  right[0] = 0.9;
  reverb.processStereo(left, right);
  assert.ok(rms(left.slice(6000, 14000)) > 0.0003);
  assert.ok(Number.isFinite(rms(left)));
});

test('spectrum peaks find piano partials', () => {
  const buffer = new Float32Array(16384);
  for (let i = 0; i < buffer.length; i++) {
    const t = i / SR;
    buffer[i] = 0.5 * Math.sin(2 * Math.PI * 261.63 * t)
      + 0.22 * Math.sin(2 * Math.PI * 523.25 * t)
      + 0.1 * Math.sin(2 * Math.PI * 784.88 * t);
  }
  const spec = spectrum(buffer, SR, { fftSize: 16384 });
  const peaks = findPeaks(spec, { maxPeaks: 6 });
  assert.ok(peaks.some((peak) => Math.abs(peak.freq - 261.63) < 4));
  assert.ok(peaks.some((peak) => Math.abs(peak.freq - 523.25) < 5));
  const analysis = analyseBuffer(buffer, SR, { fftSize: 16384 });
  assert.ok(Math.abs(analysis.dominantFreq - 261.63) < 4);
  assert.ok(analysis.centroidHz > 300 && analysis.centroidHz < 900);
});

test('THD: pure sine near zero, added harmonic measured', () => {
  const pure = sine(440, 0.4, 0.6);
  assert.ok(totalHarmonicDistortion(pure, SR, 440).thdPercent < 0.05);
  const distorted = Float32Array.from(pure, (value, i) => value
    + 0.06 * Math.sin(2 * Math.PI * 880 * i / SR));
  const measured = totalHarmonicDistortion(distorted, SR, 440);
  assert.ok(Math.abs(measured.thdPercent - 10) < 0.6, `${measured.thdPercent}`);
  const levels = harmonicLevels(distorted, SR, 440, 4);
  assert.ok(Math.abs(levels[1].dbRelative + 20) < 1);
});

test('pitch estimation finds A4 and C3', () => {
  const a4 = estimatePitch(sine(440, 0.35, 0.5), SR);
  assert.equal(a4.midi, 69);
  assert.ok(Math.abs(a4.centsDeviation) < 12);
  assert.ok(a4.confidence > 0.8);
  const c3 = estimatePitch(sine(130.81, 0.5, 0.5), SR);
  assert.equal(c3.midi, 48);
});

test('RT60 estimate on decaying noise', () => {
  const length = SR * 2;
  const buffer = new Float32Array(length);
  let state = 12345;
  for (let i = 0; i < length; i++) {
    state = (state * 1103515245 + 12345) & 0x7fffffff;
    const noise = state / 0x40000000 - 1;
    buffer[i] = noise * Math.exp(-i / (0.32 * SR));
  }
  const estimate = estimateRt60(buffer, SR);
  assert.ok(estimate.rt60Seconds > 1.4 && estimate.rt60Seconds < 3.2,
    `${estimate.rt60Seconds}`);
});

test('WAV roundtrip at 16/24/float with dither', () => {
  const left = sine(440, 0.2, 0.7);
  const right = sine(554, 0.2, 0.6);
  for (const options of [
    { bitDepth: 16, dither: true },
    { bitDepth: 24 },
    { bitDepth: 32, float: true },
    { bitDepth: 8 },
  ]) {
    const bytes = encodeWav({ channels: [left, right], sampleRate: SR, ...options });
    const decoded = decodeWav(bytes);
    assert.equal(decoded.sampleRate, SR);
    assert.equal(decoded.channelCount, 2);
    assert.equal(decoded.frames, left.length);
    const tolerance = options.bitDepth === 8 ? 0.01 : 0.001;
    assert.ok(Math.abs(decoded.channels[0][100] - left[100]) < tolerance);
    assert.equal(wavInfo(bytes).bitDepth, options.bitDepth);
  }
  assert.throws(() => decodeWav(new Uint8Array(50)), RangeError);
});

test('resample, normalize and trim silence', () => {
  const original = sine(440, 0.25, 0.8, 44100);
  const down = resampleSinc(original, 44100, SR);
  assert.ok(Math.abs(down.length - original.length / 2) < 4);
  const pitch = estimatePitch(down, SR);
  assert.equal(pitch.midi, 69);
  const left = Float32Array.from([0, 0, 0.2, -0.4, 0.1, 0, 0]);
  const right = Float32Array.from(left);
  const trimmed = trimSilence([left, right], -40);
  assert.equal(trimmed.startFrame, 2);
  const normL = sine(440, 0.1, 0.3);
  const normR = sine(440, 0.1, 0.2);
  normalizeStereo(normL, normR, 0.9);
  assert.ok(Math.abs(Math.max(...normL.map(Math.abs)) - 0.9) < 0.02);
});

test('presets list, validate, merge, serialize, mutate', () => {
  assert.ok(listPresets().length >= 10);
  const felt = getPreset('feltPiano');
  assert.ok(felt.hardness < getPreset('concertGrand').hardness);
  assert.ok(validatePreset(felt).ok);
  assert.ok(!validatePreset({ a4: 900 }).ok);
  const merged = mergePreset('baroque', { reverbWet: 0.3 });
  assert.equal(merged.a4, 415.3);
  assert.equal(merged.temperament, 'werckmeister3');
  assert.equal(merged.reverbWet, 0.3);
  const restored = deserializePreset(serializePreset(merged));
  assert.equal(restored.temperament, 'werckmeister3');
  const mutated = mutatePreset('concertGrand', 0.2, 3);
  assert.ok(validatePreset(mutated).ok);
  assert.ok(presetDifference('upright', 'concertGrand').length > 3);
  assert.throws(() => getPreset('nope'), RangeError);
});

test('engine renders a score with pedals to audible stereo', () => {
  const engine = createPiano({
    sampleRate: SR,
    hallDurationSeconds: 1.1,
    preset: 'recitalGrand',
  });
  const rendered = engine.renderScoreText(
    '@mf ped:down [C3,G3,C4,E4]:h [F3,A3,C4,F4]:h ped:up [C3,G3,C4,E4]:h',
    { tempo: 90, tailSeconds: 0.7 },
  );
  assert.equal(rendered.statistics.noteCount, 12);
  assert.ok(rendered.peak > 0.1 && rendered.peak <= 0.95);
  assert.ok(rms(rendered.left) > 0.01);
  assert.ok(rms(rendered.right) > 0.01);
  const wav = engine.exportWav(rendered, { bitDepth: 16 });
  assert.equal(decodeWav(wav).channelCount, 2);
  const state = engine.state();
  assert.equal(state.heldNotes.length, 0);
  assert.ok(state.voices.noteOnCount >= 12);
});

test('engine sustain pedal prolongs decay vs dry release', () => {
  const make = () => createPiano({
    sampleRate: SR,
    useReverb: false,
    useMasterCompressor: false,
    sympatheticAmount: 0,
  });
  const dry = make();
  const dryRender = dry.renderEvents(
    [{ type: 'note', midi: 60, time: 0, duration: 0.15, velocity: 95 }],
    0.4,
    { tailSeconds: 0.9 },
  );
  const wet = make();
  const wetRender = wet.renderEvents(
    [
      { type: 'pedal', pedal: 'sustain', value: 1, time: 0 },
      { type: 'note', midi: 60, time: 0.01, duration: 0.15, velocity: 95 },
    ],
    0.4,
    { tailSeconds: 0.9 },
  );
  const tailStart = Math.round(0.85 * SR);
  assert.ok(rms(wetRender.left.slice(tailStart))
    > rms(dryRender.left.slice(tailStart)) * 2.5);
});

test('engine soft pedal quiets and sostenuto holds bass', () => {
  const engine = createPiano({
    sampleRate: SR,
    useReverb: false,
    hallDurationSeconds: 0.6,
  });
  engine.noteOn(36, 100);
  engine.setPedal('sostenuto', 1);
  engine.noteOff(36);
  engine.noteOn(72, 80);
  engine.noteOff(72);
  const block = engine.processBlock(8192);
  assert.ok(rms(block.left) > 0.002);
  assert.deepEqual(engine.state().pedals.sostenutoCaptured, [36]);
  engine.panic();
  assert.equal(engine.state().voices.active, 0);
});

test('engine renders imported MIDI and exports it back', () => {
  const engine = createPiano({ sampleRate: SR, hallDurationSeconds: 0.8 });
  const bytes = notesToSMF(
    [
      { midi: 57, beat: 0, durationBeats: 1, velocity: 85 },
      { midi: 60, beat: 1, durationBeats: 1, velocity: 88 },
      { midi: 64, beat: 2, durationBeats: 2, velocity: 92 },
    ],
    { bpm: 120, pedals: [{ beat: 0, value: 1 }, { beat: 4, value: 0 }] },
  );
  const rendered = engine.renderMidi(bytes, { tailSeconds: 0.5 });
  assert.equal(rendered.summary.noteCount, 3);
  assert.ok(rendered.peak > 0.05);
  const exported = engine.exportMidi(rendered.notes, { bpm: 120 });
  assert.equal(midiFileSummary(decodeSMF(exported)).noteCount, 3);
});

test('demo render produces wav and analysis', () => {
  const demo = renderDemo({ sampleRate: SR, hallDurationSeconds: 0.9 });
  assert.ok(demo.peak > 0.05);
  assert.equal(decodeWav(demo.wav).sampleRate, SR);
  assert.ok(demo.analysis.centroidHz > 200);
  assert.ok(demo.analysis.peaks.length > 0);
});

test('tuning table from engine honours preset temperament', () => {
  const engine = createPiano({
    sampleRate: SR,
    preset: 'baroque',
    hallDurationSeconds: 0.5,
  });
  const table = engine.tuning();
  assert.equal(table.length, 88);
  const a4 = table.find((row) => row.midi === 69);
  assert.ok(Math.abs(a4.freq - 415.3) < 3);
  assert.equal(engine.keyboardLayout().length, 88);
});

test('suwaki fortepianu: widoczna wartosc i aria-valuetext z jednostka', async () => {
  const { readFileSync } = await import('node:fs');
  const html = readFileSync(new URL('../play/daw15.html', import.meta.url), 'utf8');
  assert.ok(html.includes('id="volVal">80%'));
  assert.ok(html.includes('aria-valuetext="80 procent"'));
  assert.ok(html.includes('aria-valuetext="88 na 127"'));
  assert.ok(html.includes("$('volRange').setAttribute('aria-valuetext'"));
  assert.ok(html.includes("$('velRange').setAttribute('aria-valuetext'"));
});
