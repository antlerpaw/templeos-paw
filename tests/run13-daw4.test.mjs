import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GuitarAmp, createAmp, daw4Info, DAW4_MODULES,
  clamp, dbToGain, gainToDb, midiToFreq, SeededRandom, DelayLine,
  Biquad, BiquadCascade, butterworthLowpass, StateVariableFilter,
  fft, magnitudeSpectrum, peakFrequency, totalHarmonicDistortion,
  analyzeBuffer, fftConvolve, directConvolve, spectralCentroid,
  shapeTanh, shapeSoft, shapeHard, shapeFuzz, applyShaper, SHAPER_TYPES,
  Waveshaper, Preamp, distortionPedal, transferCurve,
  ToneStack, GraphicEq, interpolateTone,
  NoiseGate, Compressor, Limiter, compressorGainDb, EnvelopeFollower,
  Lfo, Chorus, Flanger, Phaser, Tremolo, Vibrato,
  DelayPedal, PingPongDelay, delayTimeForTempo, delayPreset,
  Reverb, SpringReverb, generateReverbImpulse,
  Cabinet, generateCabinetIr, listCabinetModels, cabinetDescription,
  PowerAmp, RectifierSag, listTubeTypes,
  Wah, AutoWah, wahPreset,
  sineWave, pluckedString, chordBuffer, demoRiff, pinkNoise, sineSweep,
  encodeWav, decodeWav, wavInfo, renderOffline, trimSilence,
  UndoHistory, diffStates,
  MidiCcMapper, ccToParamValue, paramValueToCc, buildCcMessage, parseMidiMessage,
  AMP_PRESETS, listPresets, findPreset, morphPresets, randomPreset,
  validatePreset, serializePreset, deserializePreset, PresetBank, defaultAmpParams,
  peakLevel, rmsLevel,
} from '../src/daw4/index.mjs';

const SR = 48000;
function assertFiniteBuffer(buffer, label = 'buffer') {
  for (let i = 0; i < buffer.length; i++) {
    assert.ok(Number.isFinite(buffer[i]), `${label}[${i}] not finite: ${buffer[i]}`);
  }
}

test('util conversions and helpers', () => {
  assert.equal(clamp(5, 0, 1), 1);
  assert.ok(Math.abs(dbToGain(0) - 1) < 1e-12);
  assert.ok(Math.abs(gainToDb(2) - 6.0206) < 0.001);
  assert.ok(Math.abs(midiToFreq(69) - 440) < 1e-9);
  assert.ok(Math.abs(midiToFreq(40) - 82.4069) < 0.01);
  const rngA = new SeededRandom(42);
  const rngB = new SeededRandom(42);
  assert.equal(rngA.next(), rngB.next());
  const line = new DelayLine(100);
  line.write(1);
  line.write(0.5);
  assert.ok(Math.abs(line.read(0) - 0.5) < 1e-6);
  assert.ok(Math.abs(line.read(1) - 1) < 1e-6);
});

test('biquad lowpass attenuates highs, highpass attenuates lows', () => {
  const lp = new Biquad(SR, 'lowpass', 500, 0.7071);
  assert.ok(lp.magnitudeDbAt(100) > -1);
  assert.ok(lp.magnitudeDbAt(8000) < -20);
  const hp = new Biquad(SR, 'highpass', 500, 0.7071);
  assert.ok(hp.magnitudeDbAt(60) < -20);
  assert.ok(hp.magnitudeDbAt(4000) > -1);
  const peak = new Biquad(SR, 'peaking', 1000, 1, 9);
  assert.ok(peak.magnitudeDbAt(1000) > 7);
  const cascade = butterworthLowpass(SR, 1000, 4);
  assert.ok(cascade.magnitudeDbAt(8000) < -40);
  const out = cascade.process(sineWave(SR, 440, 0.05, 0.5));
  assertFiniteBuffer(out);
  assert.ok(rmsLevel(out) > 0.1);
  const svf = new StateVariableFilter(SR, 900, 0.6);
  assertFiniteBuffer(svf.process(sineWave(SR, 440, 0.02, 0.5), 'bandpass'));
  assert.throws(() => new Biquad(SR, 'bogus', 1000), RangeError);
});

test('FFT round-trip and spectrum peak', () => {
  const real = new Float64Array([1, 0.5, -0.25, 0.125, 0, 0, 0, 0]);
  const imag = new Float64Array(8);
  const original = [...real];
  fft(real, imag, false);
  fft(real, imag, true);
  for (let i = 0; i < 8; i++) assert.ok(Math.abs(real[i] - original[i]) < 1e-10);
  const tone = sineWave(SR, 1000, 0.25, 0.6);
  const peak = peakFrequency(tone, SR);
  assert.ok(Math.abs(peak.frequency - 1000) < 8, `peak ${peak.frequency}`);
  const spec = magnitudeSpectrum(tone, { sampleRate: SR });
  assert.ok(spec.magnitudes.length > 1000);
  assert.ok(spectralCentroid(tone, SR) > 800);
  assert.throws(() => fft(new Float64Array(3), new Float64Array(3)), RangeError);
});

test('convolution FFT matches direct', () => {
  const signal = new Float32Array([1, 0.5, -0.5, 0.25, 0, 1]);
  const ir = new Float32Array([0.8, -0.3, 0.15]);
  const viaFft = fftConvolve(signal, ir);
  const viaDirect = directConvolve(signal, ir);
  assert.equal(viaFft.length, viaDirect.length);
  for (let i = 0; i < viaFft.length; i++) {
    assert.ok(Math.abs(viaFft[i] - viaDirect[i]) < 1e-5, `index ${i}`);
  }
});

test('THD: clean sine low, hard-clipped sine high', () => {
  const clean = sineWave(SR, 440, 0.25, 0.5);
  const cleanThd = totalHarmonicDistortion(clean, 440, SR);
  assert.ok(cleanThd.thdPercent < 0.1, `clean THD ${cleanThd.thdPercent}%`);
  const clipped = new Float32Array(clean.length);
  for (let i = 0; i < clean.length; i++) clipped[i] = shapeHard(clean[i], 6);
  const clippedThd = totalHarmonicDistortion(clipped, 440, SR);
  assert.ok(clippedThd.thdPercent > 10, `clipped THD ${clippedThd.thdPercent}%`);
  assert.ok(clippedThd.harmonics[2].magnitude > clippedThd.harmonics[1].magnitude);
});

test('waveshaper types are bounded and distinct', () => {
  for (const type of SHAPER_TYPES) {
    for (const x of [-2, -1, -0.3, 0, 0.3, 1, 2]) {
      const y = applyShaper(type, x, 4);
      assert.ok(Number.isFinite(y), `${type}(${x})`);
      assert.ok(Math.abs(y) <= 1.25, `${type}(${x})=${y}`);
    }
  }
  assert.ok(Math.abs(shapeTanh(0, 10)) < 1e-12);
  assert.equal(shapeHard(2, 1), 1);
  assert.ok(shapeSoft(0.5, 1) > 0.5);
  assert.notEqual(shapeFuzz(0.4, 2), shapeTanh(0.4, 2));
  const curve = transferCurve('tanh', 3, 101);
  assert.equal(curve.length, 101);
  assert.ok(curve[100] > 0.99);
  assert.ok(curve[0] < -0.99);
});

test('waveshaper and preamp process guitar signal with more harmonics', () => {
  const input = pluckedString(SR, 110, 0.4, { amplitude: 0.5 });
  const shaper = new Waveshaper(SR, { type: 'diode', driveDb: 28, levelDb: -10 });
  const shaped = shaper.process(input);
  assertFiniteBuffer(shaped);
  assert.ok(peakLevel(shaped) > 0.05);
  assert.ok(peakLevel(shaped) < 1.6);
  const preamp = new Preamp(SR, { type: 'triode', driveDb: 36, stages: 3 });
  const driven = preamp.process(input);
  assertFiniteBuffer(driven);
  assert.ok(rmsLevel(driven) > 0.01);
  preamp.setDriveDb(6);
  assert.equal(preamp.getParams().driveDb, 6);
  for (const kind of ['overdrive', 'distortion', 'fuzz', 'metal', 'boost', 'octaveFuzz']) {
    const pedal = distortionPedal(SR, kind);
    assertFiniteBuffer(pedal.process(input.slice(0, 4096)), kind);
  }
});

test('tone stack knobs move response in expected directions', () => {
  const flat = new ToneStack(SR, { bass: 0.5, mid: 0.5, treble: 0.5, presence: 0.5, depth: 0.5 });
  const bassy = new ToneStack(SR, { bass: 1, mid: 0.5, treble: 0.5 });
  const bright = new ToneStack(SR, { bass: 0.5, mid: 0.5, treble: 1, presence: 1 });
  const scooped = new ToneStack(SR, { bass: 0.85, mid: 0.1, treble: 0.85 });
  assert.ok(bassy.magnitudeDbAt(90) > flat.magnitudeDbAt(90) + 3);
  assert.ok(bright.magnitudeDbAt(6000) > flat.magnitudeDbAt(6000) + 3);
  assert.ok(scooped.magnitudeDbAt(600) < flat.magnitudeDbAt(600) - 3);
  const curve = flat.responseCurve(32);
  assert.equal(curve.length, 32);
  assertFiniteBuffer(flat.process(sineWave(SR, 220, 0.03, 0.4)));
  const eq = new GraphicEq(SR);
  eq.applyPreset('scoop');
  assert.ok(eq.magnitudeDbAt(640) < eq.magnitudeDbAt(80));
  const mid = interpolateTone({ bass: 0 }, { bass: 1 }, 0.5);
  assert.equal(mid.bass, 0.5);
});

test('noise gate silences quiet signal and opens for loud', () => {
  const gate = new NoiseGate(SR, { thresholdDb: -36, releaseMs: 60 });
  const quiet = sineWave(SR, 220, 0.3, 0.002);
  const quietOut = gate.process(quiet);
  assert.ok(rmsLevel(quietOut) < rmsLevel(quiet) * 0.2);
  assert.equal(gate.isOpen(), false);
  const loud = sineWave(SR, 220, 0.3, 0.5);
  const loudOut = gate.process(loud);
  assert.ok(rmsLevel(loudOut) > rmsLevel(loud) * 0.6);
  assert.equal(gate.isOpen(), true);
});

test('compressor reduces loud signal and static curve is monotonic', () => {
  assert.equal(compressorGainDb(-30, -18, 4, 0), 0);
  assert.ok(compressorGainDb(-2, -18, 4, 0) < -10);
  const comp = new Compressor(SR, { thresholdDb: -24, ratio: 6, makeupDb: 0, attackMs: 2, releaseMs: 80 });
  const loud = sineWave(SR, 220, 0.4, 0.85);
  const out = comp.process(loud);
  assert.ok(rmsLevel(out) < rmsLevel(loud) * 0.75);
  assert.ok(comp.currentGainReductionDb() < -3);
  const curve = comp.staticCurve(21);
  for (let i = 1; i < curve.length; i++) {
    assert.ok(curve[i].outputDb >= curve[i - 1].outputDb - 1e-9);
  }
  const limiter = new Limiter(SR, { ceilingDb: -1 });
  const limited = limiter.process(sineWave(SR, 220, 0.1, 1.8));
  assert.ok(peakLevel(limited) <= dbToGain(-1) + 1e-6);
  const follower = new EnvelopeFollower(SR, 2, 50);
  assert.ok(follower.processSample(0.9) > 0);
});

test('modulation pedals produce finite, changed output', () => {
  const input = chordBuffer(SR, [45, 52, 57], 0.35);
  const pedals = [
    new Chorus(SR, { mix: 0.5 }),
    new Flanger(SR, { feedback: 0.6, mix: 0.5 }),
    new Phaser(SR, { stages: 6, mix: 0.5 }),
    new Tremolo(SR, { depth: 0.8, rateHz: 6 }),
    new Vibrato(SR, { depthCents: 30 }),
  ];
  for (const pedal of pedals) {
    const out = pedal.process(input);
    assertFiniteBuffer(out, pedal.constructor.name);
    assert.ok(rmsLevel(out) > 0.005, pedal.constructor.name);
    let differs = false;
    for (let i = 0; i < out.length; i += 97) {
      if (Math.abs(out[i] - input[i]) > 0.01) differs = true;
    }
    assert.ok(differs, `${pedal.constructor.name} should change signal`);
  }
  const lfo = new Lfo(SR, { rateHz: 1, shape: 'triangle' });
  const values = Array.from({ length: 1000 }, () => lfo.next());
  assert.ok(Math.max(...values) <= 1 && Math.min(...values) >= -1);
});

test('delay repeats signal, tempo math, ping-pong stereo', () => {
  assert.ok(Math.abs(delayTimeForTempo(120, 'quarter') - 500) < 1e-9);
  assert.ok(Math.abs(delayTimeForTempo(120, 'dottedEighth') - 375) < 1e-9);
  const delay = new DelayPedal(SR, { timeMs: 100, feedback: 0.4, mix: 0.7 });
  const impulse = new Float32Array(SR / 2);
  impulse[0] = 0.9;
  const out = delay.process(impulse);
  const echoIndex = Math.round(0.1 * SR);
  let echoPeak = 0;
  for (let i = echoIndex - 200; i < echoIndex + 200; i++) echoPeak = Math.max(echoPeak, Math.abs(out[i]));
  assert.ok(echoPeak > 0.1, `echo peak ${echoPeak}`);
  assert.equal(delay.tapTempo(1000), delay.timeMs);
  delay.tapTempo(1500);
  assert.ok(Math.abs(delay.timeMs - 500) < 1);
  const ping = new PingPongDelay(SR, { timeMs: 120, mix: 0.5 });
  const stereo = ping.processStereo(impulse, impulse);
  assertFiniteBuffer(stereo.left);
  assertFiniteBuffer(stereo.right);
  assertFiniteBuffer(delayPreset(SR, 'tape').process(impulse.slice(0, 8192)));
});

test('reverb creates a decaying tail', () => {
  const reverb = new Reverb(SR, { type: 'hall', mix: 0.6, decay: 0.7 });
  const impulse = new Float32Array(SR);
  impulse[100] = 0.9;
  const out = reverb.process(impulse);
  assertFiniteBuffer(out);
  const early = rmsLevel(out.subarray(2000, 12000));
  const late = rmsLevel(out.subarray(36000, 47000));
  assert.ok(early > 0.001, `early tail ${early}`);
  assert.ok(early > late, `tail should decay ${early} vs ${late}`);
  assert.ok(reverb.tailTimeEstimateSeconds() > 0.3);
  reverb.setType('cathedral');
  assert.equal(reverb.getParams().type, 'cathedral');
  const spring = new SpringReverb(SR, { mix: 0.5 });
  assertFiniteBuffer(spring.process(impulse.slice(0, 16384)));
  const ir = generateReverbImpulse(SR, 0.5, 0.6, 5);
  assert.equal(ir.length, SR / 2);
  assertFiniteBuffer(ir);
});

test('cabinet IR generation and convolution tame fizz', () => {
  assert.ok(listCabinetModels().length >= 8);
  assert.match(cabinetDescription('4x12-modern').label, /4x12/);
  const ir = generateCabinetIr(SR, { model: '4x12-modern', micPosition: 'capEdge' });
  assert.ok(ir.length > 1000);
  assertFiniteBuffer(ir);
  const cabinet = new Cabinet(SR, { model: '4x12-vintage' });
  const fizzy = sineWave(SR, 9000, 0.2, 0.5);
  const tamed = cabinet.processOffline(fizzy);
  assert.ok(rmsLevel(tamed) < rmsLevel(fizzy) * 0.55, `9kHz through cab ${rmsLevel(tamed)}`);
  const body = sineWave(SR, 220, 0.2, 0.5);
  const bodyOut = new Cabinet(SR).processOffline(body);
  assert.ok(rmsLevel(bodyOut) > 0.05);
  cabinet.setModel('1x12-open');
  assert.equal(cabinet.getParams().model, '1x12-open');
  assert.throws(() => cabinet.setModel('nope'), RangeError);
});

test('power amp sag drops supply under load and tubes differ', () => {
  assert.ok(listTubeTypes().includes('EL34'));
  const amp = new PowerAmp(SR, { tubeType: 'EL84', master: 0.9, sagAmount: 0.9 });
  const loud = sineWave(SR, 110, 0.4, 0.8);
  const out = amp.process(loud);
  assertFiniteBuffer(out);
  assert.ok(amp.supplyVoltageLevel() < 0.97, `supply ${amp.supplyVoltageLevel()}`);
  const stiff = new PowerAmp(SR, { tubeType: 'KT88', master: 0.9, sagAmount: 0 });
  stiff.process(sineWave(SR, 110, 0.4, 0.8));
  assert.ok(stiff.supplyVoltageLevel() > amp.supplyVoltageLevel());
  const rectifier = new RectifierSag(SR, { type: 'tube', amount: 0.8 });
  assertFiniteBuffer(rectifier.process(loud));
  assert.ok(rectifier.voltage < 1);
});

test('wah sweeps resonance and auto-wah follows envelope', () => {
  const wah = new Wah(SR, { q: 6 });
  assert.ok(wah.frequencyForPosition(1) > wah.frequencyForPosition(0) * 4);
  const input = chordBuffer(SR, [45, 52], 0.3);
  const swept = wah.sweep(input, 0.05, 0.95);
  assertFiniteBuffer(swept);
  assert.ok(rmsLevel(swept) > 0.005);
  const auto = new AutoWah(SR, { sensitivity: 0.8 });
  const autoOut = auto.process(input);
  assertFiniteBuffer(autoOut);
  assert.ok(auto.wah.position > 0.2);
  assertFiniteBuffer(wahPreset(SR, 'funk').process(input.slice(0, 4096)));
});

test('signal generators: pluck decays, chord and riff have energy', () => {
  const pluck = pluckedString(SR, 82.4, 0.6, { amplitude: 0.5 });
  const head = rmsLevel(pluck.subarray(0, 4000));
  const tail = rmsLevel(pluck.subarray(pluck.length - 4000));
  assert.ok(head > tail * 1.5, `pluck decay ${head} vs ${tail}`);
  const chord = chordBuffer(SR, [40, 47, 52, 59], 0.4);
  assert.ok(peakLevel(chord) > 0.1);
  const riff = demoRiff(SR);
  assert.ok(riff.length > SR);
  assert.ok(rmsLevel(riff) > 0.01);
  assertFiniteBuffer(pinkNoise(SR, 0.1, 0.4));
  const sweep = sineSweep(SR, 80, 8000, 0.2, 0.4);
  assert.ok(peakLevel(sweep) <= 0.41);
});

test('WAV encode/decode round-trip 16/24/float and stereo', () => {
  const mono = sineWave(SR, 440, 0.1, 0.5);
  for (const options of [{ bitDepth: 16 }, { bitDepth: 24 }, { bitDepth: 32, float: true }]) {
    const bytes = encodeWav([mono], SR, options);
    assert.equal(String.fromCharCode(...bytes.slice(0, 4)), 'RIFF');
    const decoded = decodeWav(bytes);
    assert.equal(decoded.sampleRate, SR);
    assert.equal(decoded.channels.length, 1);
    assert.equal(decoded.frames, mono.length);
    let maxError = 0;
    for (let i = 0; i < mono.length; i++) {
      maxError = Math.max(maxError, Math.abs(decoded.channels[0][i] - mono[i]));
    }
    assert.ok(maxError < 0.001, `bitDepth ${options.bitDepth} error ${maxError}`);
  }
  const stereo = encodeWav([mono, mono], SR, { bitDepth: 16, dither: true });
  assert.equal(wavInfo(stereo).channels, 2);
  assert.throws(() => decodeWav(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])), RangeError);
  const padded = new Float32Array(1000);
  padded.set(sineWave(SR, 440, 0.01, 0.5), 300);
  assert.ok(trimSilence(padded).length < 700);
});

test('undo history: push, undo, redo, coalesce, transaction', () => {
  const history = new UndoHistory({ initial: { gain: 1 }, limit: 10 });
  history.push({ gain: 2 }, 'gain 2');
  history.push({ gain: 3 }, 'gain 3');
  assert.equal(history.undo().gain, 2);
  assert.equal(history.undo().gain, 1);
  assert.equal(history.canUndo(), false);
  assert.equal(history.redo().gain, 2);
  history.push({ gain: 5 }, 'knob', { coalesceKey: 'gain', now: 1000 });
  history.push({ gain: 6 }, 'knob', { coalesceKey: 'gain', now: 1100 });
  assert.equal(history.undo().gain, 2);
  history.beginTransaction('preset load');
  history.push({ gain: 9 }, 'inside');
  history.rollbackTransaction();
  assert.equal(history.peek().gain, 2);
  history.beginTransaction('preset load');
  history.push({ gain: 9 }, 'inside');
  history.commitTransaction();
  assert.equal(history.peek().gain, 9);
  assert.equal(history.undo().gain, 2);
  const restored = UndoHistory.deserialize(history.serialize());
  assert.equal(restored.peek().gain, 2);
  const diff = diffStates({ a: { b: 1 } }, { a: { b: 2 } });
  assert.deepEqual(diff, [{ path: 'a.b', from: 1, to: 2 }]);
});

test('MIDI CC mapping, curves, learn, messages', () => {
  assert.ok(Math.abs(ccToParamValue(127, 'tone.bass') - 1) < 1e-9);
  assert.ok(Math.abs(ccToParamValue(0, 'tone.bass') - 0) < 1e-9);
  assert.equal(paramValueToCc(1, 'tone.bass'), 127);
  assert.equal(ccToParamValue(100, 'pedal.delay.enabled'), true);
  const mapper = new MidiCcMapper({ smoothing: 0 });
  const result = mapper.handleCc(17, 127, 0);
  assert.equal(result.path, 'tone.bass');
  assert.ok(Math.abs(result.value - 1) < 1e-9);
  assert.equal(mapper.handleCc(99, 64, 0), null);
  mapper.startLearn('reverb.decay');
  assert.equal(mapper.isLearning(), true);
  const learned = mapper.handleCc(42, 64, 0);
  assert.equal(learned.learned, true);
  assert.equal(mapper.mappingFor(42).path, 'reverb.decay');
  const bytes = buildCcMessage(2, 17, 100);
  const parsed = parseMidiMessage(bytes);
  assert.equal(parsed.type, 'controlChange');
  assert.equal(parsed.channel, 2);
  const program = mapper.handleMessage(new Uint8Array([0xc0, 5]));
  assert.equal(program.type, 'programChange');
  assert.equal(program.program, 5);
  const restored = MidiCcMapper.deserialize(mapper.serialize());
  assert.equal(restored.mappingFor(42).path, 'reverb.decay');
});

test('presets: catalog, validation, morph, random, bank', () => {
  assert.ok(AMP_PRESETS.length >= 12);
  assert.ok(listPresets('metal').length >= 2);
  const found = findPreset('british crunch');
  assert.equal(found.name, 'British Crunch');
  assert.equal(findPreset('does not exist'), null);
  assert.deepEqual(validatePreset(defaultAmpParams()), []);
  assert.ok(validatePreset({ name: '', tone: { bass: 4 } }).length >= 2);
  const clean = findPreset('Crystal Clean');
  const metal = findPreset('Modern High Gain');
  const morphed = morphPresets(clean, metal, 0.5);
  assert.ok(morphed.preamp.driveDb > clean.preamp.driveDb);
  assert.ok(morphed.preamp.driveDb < metal.preamp.driveDb);
  const randomA = randomPreset(123);
  const randomB = randomPreset(123);
  assert.deepEqual(randomA, randomB);
  const roundTrip = deserializePreset(serializePreset(metal));
  assert.equal(roundTrip.name, metal.name);
  assert.equal(roundTrip.cabinet.model, metal.cabinet.model);
  const bank = new PresetBank();
  bank.save({ ...defaultAmpParams(), name: 'My Tone' });
  assert.equal(bank.load('My Tone').name, 'My Tone');
  assert.ok(bank.list().some((p) => p.name === 'My Tone' && p.factory === false));
  const bank2 = new PresetBank();
  assert.equal(bank2.importJson(bank.exportJson()), 1);
});

test('full amp chain renders every preset finitely', () => {
  const input = chordBuffer(SR, [40, 47, 52], 0.35, { amplitude: 0.45 });
  for (const { name } of listPresets()) {
    const amp = createAmp(SR, name);
    const out = amp.process(new Float32Array(input));
    assertFiniteBuffer(out, name);
    assert.ok(peakLevel(out) <= 1.001, `${name} peak ${peakLevel(out)}`);
    assert.ok(rmsLevel(out) > 0.005, `${name} rms ${rmsLevel(out)}`);
  }
});

test('amp params, undo/redo, pedal toggle, bypass', () => {
  const amp = createAmp(SR, 'Crystal Clean');
  assert.equal(amp.getParam('tone.bass'), 0.58);
  amp.setParam('tone.bass', 0.9);
  assert.equal(amp.getParam('tone.bass'), 0.9);
  amp.undo();
  assert.equal(amp.getParam('tone.bass'), 0.58);
  amp.redo();
  assert.equal(amp.getParam('tone.bass'), 0.9);
  const delayWas = amp.getParam('delay.enabled');
  assert.equal(amp.togglePedal('delay'), !delayWas);
  amp.loadPreset('Modern High Gain');
  assert.equal(amp.getParams().name, 'Modern High Gain');
  amp.undo();
  assert.notEqual(amp.getParams().name, 'Modern High Gain');
  const input = sineWave(SR, 220, 0.05, 0.4);
  amp.setBypassed(true);
  const bypassed = amp.process(input);
  assert.deepEqual([...bypassed], [...input]);
  amp.setBypassed(false);
  assert.equal(amp.chainDescription().length, 18);
  assert.throws(() => amp.loadPreset('nope'), RangeError);
});

test('amp MIDI control and program change', () => {
  const amp = createAmp(SR, 'Crystal Clean');
  amp.midi.smoothing = 0;
  const result = amp.handleMidiCc(19, 127, 0);
  assert.equal(result.path, 'tone.treble');
  assert.ok(amp.getParam('tone.treble') > 0.95);
  const pedal = amp.handleMidiCc(82, 127, 0);
  assert.equal(pedal.path, 'pedal.delay.enabled');
  assert.equal(amp.getParam('delay.enabled'), true);
  const message = amp.handleMidiMessage(new Uint8Array([0xc0, 2]));
  assert.equal(message.type, 'programChange');
  assert.equal(amp.getParams().name, AMP_PRESETS[2].name);
  amp.learnMidiCc('reverb.decay');
  amp.handleMidiCc(55, 90, 0);
  assert.equal(amp.midi.mappingFor(55).path, 'reverb.decay');
});

test('offline render with tail, WAV export, analysis', () => {
  const amp = createAmp(SR, 'Ambient Wash');
  const input = pluckedString(SR, 196, 0.4, { amplitude: 0.5 });
  const rendered = amp.renderOffline(input, { tailSeconds: 0.6 });
  assert.equal(rendered.length, input.length + Math.round(0.6 * SR));
  assertFiniteBuffer(rendered);
  const tailRms = rmsLevel(rendered.subarray(input.length + 8000));
  assert.ok(tailRms > 0.0005, `reverb/delay tail ${tailRms}`);
  const wav = amp.renderToWav(input, { tailSeconds: 0.25, bitDepth: 24 });
  const info = wavInfo(wav);
  assert.equal(info.bitDepth, 24);
  assert.ok(info.durationSeconds > 0.6);
  const analysis = amp.analyze(sineWave(SR, 440, 0.25, 0.4), { fundamentalHz: 440 });
  assert.ok(analysis.peak > 0);
  assert.ok(analysis.thd.thdPercent >= 0);
  const generic = renderOffline(new DelayPedal(SR, { mix: 0.4 }), input, { sampleRate: SR, tailSeconds: 0.2 });
  assert.ok(generic.length > input.length);
  const bufferAnalysis = analyzeBuffer(sineWave(SR, 880, 0.2, 0.5), SR);
  assert.ok(Math.abs(bufferAnalysis.dominantFrequency - 880) < 15);
});

test('daw4 info and module surface', () => {
  const info = daw4Info();
  assert.equal(info.name, 'DAW4 Guitar Amp');
  assert.ok(info.presetCount >= 12);
  assert.ok(DAW4_MODULES.includes('cabinet'));
  assert.ok(new GuitarAmp(SR) instanceof GuitarAmp);
});
