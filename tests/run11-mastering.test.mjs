import assert from "node:assert/strict";
import test from "node:test";
import * as M from "../src/mastering/index.mjs";

const SR = 48000;
const approx = (actual, expected, tol, msg = "") =>
  assert.ok(Math.abs(actual - expected) <= tol, `${msg} ${actual} !~= ${expected} ±${tol}`);

test("util dB conversions round-trip", () => {
  approx(M.linToDb(M.dbToLin(-14)), -14, 1e-9);
  approx(M.dbToLin(0), 1, 1e-12);
  assert.equal(M.linToDb(0), -120);
});

test("FFT finds dominant frequency and magnitude", () => {
  const input = M.sineWave(440, SR, 4096, 0.8);
  const dom = M.dominantFrequency(input, SR);
  approx(dom.frequency, 440, 3);
  approx(dom.magnitude, 0.8, 0.05);
});

test("FFT/IFFT round-trip", () => {
  const input = M.whiteNoise(1024, 0.5, 7);
  const { real, imag } = M.fftReal(input);
  const back = M.ifftReal(real, imag);
  for (let i = 0; i < input.length; i++) approx(back[i], input[i], 1e-9);
});

test("windows: hann endpoints and coherent gain", () => {
  const w = M.makeWindow("hann", 1024);
  approx(w[0], 0, 1e-12);
  approx(w[512], 1, 0.01);
  approx(M.windowCoherentGain("hann"), 0.5, 0.01);
  approx(M.windowCoherentGain("rectangular"), 1, 1e-9);
});

test("FFT convolution matches direct convolution", () => {
  const a = M.whiteNoise(200, 1, 3);
  const b = M.whiteNoise(50, 1, 4);
  const fast = M.convolveFft(a, b);
  const slow = M.convolveDirect(a, b);
  assert.equal(fast.length, slow.length);
  for (let i = 0; i < fast.length; i++) approx(fast[i], slow[i], 1e-4);
});

test("biquad lowpass/highpass magnitude response", () => {
  const lp = new M.Biquad("lowpass", SR, 1000, Math.SQRT1_2);
  approx(lp.magnitudeDbAt(100), 0, 0.1);
  approx(lp.magnitudeDbAt(1000), -3.01, 0.2);
  assert.ok(lp.magnitudeDbAt(10000) < -35);
  const hp = new M.Biquad("highpass", SR, 1000, Math.SQRT1_2);
  assert.ok(hp.magnitudeDbAt(100) < -35);
  approx(hp.magnitudeDbAt(10000), 0, 0.1);
});

test("parametric EQ peaking boost at center, shelves", () => {
  const eq = new M.ParametricEQ(SR, [
    { id: "p", type: "peaking", freq: 1000, q: 1, gainDb: 6 },
    { id: "s", type: "lowshelf", freq: 100, q: 0.6, gainDb: 3 },
  ]);
  approx(eq.magnitudeDbAt(1000), 6, 0.3);
  assert.ok(eq.magnitudeDbAt(60) > 1.5);
  const out = eq.process(M.sineWave(1000, SR, SR, 0.25));
  assert.ok(M.rmsOf(out.subarray(SR / 2)) > M.rmsOf(M.sineWave(1000, SR, SR / 2, 0.25)) * 1.6);
  assert.equal(eq.responseCurve(32).length, 32);
  const restored = M.ParametricEQ.fromJSON(eq.toJSON());
  approx(restored.magnitudeDbAt(1000), eq.magnitudeDbAt(1000), 1e-9);
});

test("notch removes target frequency, allpass keeps magnitude", () => {
  const notch = new M.Biquad("notch", SR, 1000, 8);
  assert.ok(notch.magnitudeDbAt(1000) < -40);
  const ap = new M.Biquad("allpass", SR, 1000, 1);
  approx(ap.magnitudeDbAt(100), 0, 0.01);
  approx(ap.magnitudeDbAt(5000), 0, 0.01);
});

test("butterworth cascade order steepens slope", () => {
  const order2 = M.butterworthCascade("lowpass", SR, 1000, 2);
  const order8 = M.butterworthCascade("lowpass", SR, 1000, 8);
  assert.ok(order8.magnitudeDbAt(4000, SR) < order2.magnitudeDbAt(4000, SR) - 20);
  approx(order8.magnitudeDbAt(1000, SR), -3.01, 0.3);
});

test("compressor reduces loud signal, soft knee curve", () => {
  const comp = new M.Compressor({ sampleRate: SR, thresholdDb: -20, ratio: 4, attackMs: 1, releaseMs: 50 });
  const input = M.sineWave(1000, SR, SR, 0.9);
  const out = comp.process(input);
  assert.ok(M.peakOf(out.subarray(SR / 2)) < 0.35);
  assert.ok(comp.maxGainReductionDb < -8);
  approx(M.compressorStaticCurveDb(-20, -20, 4, 0), -20, 1e-9);
  approx(M.compressorStaticCurveDb(0, -20, 4, 0), -15, 1e-9);
});

test("compressor linked stereo keeps balance", () => {
  const comp = new M.Compressor({ sampleRate: SR, thresholdDb: -20, ratio: 4, attackMs: 1, releaseMs: 50 });
  const left = M.sineWave(1000, SR, SR, 0.9);
  const right = M.sineWave(1000, SR, SR, 0.45);
  const [outL, outR] = comp.processChannels([left, right]);
  const ratio = M.rmsOf(outR.subarray(SR / 2)) / M.rmsOf(outL.subarray(SR / 2));
  approx(ratio, 0.5, 0.03);
});

test("limiter respects ceiling with lookahead", () => {
  const limiter = new M.Limiter({ sampleRate: SR, ceilingDb: -1, lookaheadMs: 2, releaseMs: 50 });
  const input = M.sineWave(100, SR, SR, 1.5);
  const [out] = limiter.processChannels([input, input]);
  assert.ok(M.peakOf(out) <= M.dbToLin(-1) + 1e-6);
  assert.equal(limiter.latencySamples(), 96);
});

test("gate silences quiet, passes loud; expander attenuates below threshold", () => {
  const gate = new M.NoiseGate({ sampleRate: SR, thresholdDb: -30, rangeDb: 60 });
  const quiet = gate.process(M.sineWave(440, SR, SR / 2, 0.001));
  assert.ok(M.rmsOf(quiet.subarray(10000)) < 0.0001);
  const gate2 = new M.NoiseGate({ sampleRate: SR, thresholdDb: -30 });
  const loud = gate2.process(M.sineWave(440, SR, SR / 2, 0.5));
  assert.ok(M.rmsOf(loud.subarray(10000)) > 0.3);
  assert.ok(gate2.isOpen());
  const expander = new M.Expander({ sampleRate: SR, thresholdDb: -20, ratio: 3, rangeDb: 40 });
  const expanded = expander.process(M.sineWave(440, SR, SR / 2, 0.01));
  assert.ok(M.rmsOf(expanded.subarray(10000)) < 0.005);
});

test("envelope follower attack/release and RMS mode", () => {
  const env = new M.EnvelopeFollower(SR, 1, 100, "peak");
  let level = 0;
  for (let i = 0; i < 4800; i++) level = env.processSample(0.8);
  approx(level, 0.8, 0.02);
  for (let i = 0; i < 4800; i++) level = env.processSample(0);
  assert.ok(level < 0.4 && level > 0.05);
});

test("Linkwitz-Riley two-way sum is magnitude-flat", () => {
  for (const freq of [50, 200, 1000, 5000]) {
    const input = M.sineWave(freq, SR, SR, 0.5);
    const xo = new M.TwoWayCrossover(SR, 1000, 4);
    const { low, high } = xo.split(input);
    const sum = Float32Array.from(low, (v, i) => v + high[i]);
    const ratio = M.rmsOf(sum.subarray(SR / 2)) / M.rmsOf(input.subarray(SR / 2));
    approx(ratio, 1, 0.01, `freq ${freq}`);
  }
  const atCrossover = new M.TwoWayCrossover(SR, 1000, 4).magnitudeDbAt(1000);
  approx(atCrossover.lowDb, -6.02, 0.3);
  approx(atCrossover.highDb, -6.02, 0.3);
});

test("multiband splitter bands isolate frequencies and recombine flat", () => {
  const splitter = new M.MultibandSplitter(SR, [200, 2000], 4);
  assert.equal(splitter.bandCount, 3);
  const bass = M.sineWave(60, SR, SR, 0.5);
  const bands = splitter.split(bass);
  assert.ok(M.rmsOf(bands[0].subarray(SR / 2)) > M.rmsOf(bands[2].subarray(SR / 2)) * 10);
  const recombined = splitter.recombine(bands);
  approx(M.rmsOf(recombined.subarray(SR / 2)) / M.rmsOf(bass.subarray(SR / 2)), 1, 0.02);
});

test("multiband compressor reduces loud band", () => {
  const mb = new M.MultibandCompressor({
    sampleRate: SR,
    crossoverFreqs: [200, 2000],
    bands: [
      { thresholdDb: -30, ratio: 8, attackMs: 5, releaseMs: 100 },
      { thresholdDb: -6, ratio: 1 },
      { thresholdDb: -6, ratio: 1 },
    ],
  });
  const input = M.sineWave(80, SR, SR, 0.9);
  const out = mb.process(input);
  assert.ok(M.rmsOf(out.subarray(SR / 2)) < M.rmsOf(input.subarray(SR / 2)) * 0.8);
  assert.equal(mb.bandInfo().length, 3);
});

test("M/S encode/decode round-trip and widener width=0 is mono", () => {
  const left = M.sineWave(440, SR, 4096, 0.6);
  const right = M.sineWave(554, SR, 4096, 0.4);
  const { mid, side } = M.encodeMidSide(left, right);
  const decoded = M.decodeMidSide(mid, side);
  for (let i = 0; i < 4096; i += 97) {
    approx(decoded.left[i], left[i], 1e-6);
    approx(decoded.right[i], right[i], 1e-6);
  }
  const mono = new M.StereoWidener({ width: 0 }).process(left, right);
  approx(M.correlation(mono.left, mono.right), 1, 1e-6);
  const wide = new M.StereoWidener({ width: 2 }).process(left, right);
  assert.ok(M.stereoStats(wide.left, wide.right).sideToMidDb >
    M.stereoStats(left, right).sideToMidDb + 3);
});

test("pan law, balance, correlation, mono compatibility", () => {
  const center = M.panLawGains(0, "minus3dB");
  approx(center.left, center.right, 1e-9);
  const leftPan = M.panLawGains(-1, "minus3dB");
  assert.ok(leftPan.left > 0.99 && leftPan.right < 0.01);
  const sine = M.sineWave(440, SR, 8192, 0.5);
  approx(M.correlation(sine, sine), 1, 1e-6);
  approx(M.correlation(sine, M.invertPolarity(sine)), -1, 1e-6);
  assert.equal(M.monoCompatibility(sine, M.invertPolarity(sine)).compatible, false);
});

test("LUFS: stereo -6dBFS 1kHz sine near -6 LUFS, mono 3dB lower", () => {
  const sine = M.sineWave(1000, SR, SR, 0.5);
  approx(M.integratedLufs([sine, sine], SR), -6.02, 0.35);
  approx(M.integratedLufs([sine], SR), -9.03, 0.35);
  const quieter = M.sineWave(1000, SR, SR, 0.05);
  approx(M.integratedLufs([sine, sine], SR) - M.integratedLufs([quieter, quieter], SR), 20, 0.2);
});

test("LUFS momentary/shortterm/LRA and gating of silence", () => {
  const loud = M.sineWave(1000, SR, SR * 4, 0.5);
  const withSilence = new Float32Array(SR * 8);
  withSilence.set(loud, SR * 4);
  const integrated = M.integratedLufs([withSilence, withSilence], SR);
  approx(integrated, -6.02, 0.6);
  assert.ok(M.maxMomentaryLufs([loud, loud], SR) > -7);
  assert.ok(M.maxShortTermLufs([loud, loud], SR) > -7);
  assert.ok(M.loudnessRange([withSilence, withSilence], SR) >= 0);
  assert.equal(M.integratedLufs([new Float32Array(SR)], SR), -Infinity);
});

test("true peak oversampling catches inter-sample peak", () => {
  const sine = M.sineWave(6000, SR, 4800, 0.9, 0.4);
  const samplePeak = M.peakDbOf(sine);
  const truePeak = M.truePeakDb(sine, 4);
  assert.ok(truePeak > samplePeak + 0.4, `${truePeak} vs ${samplePeak}`);
  assert.ok(truePeak < M.linToDb(0.9) + 0.2);
  assert.equal(M.oversample(new Float32Array(100), 4).length, 397);
});

test("normalizeToLufs hits target and respects ceiling", () => {
  const sine = M.sineWave(1000, SR, SR, 0.1);
  const result = M.normalizeToLufs([sine, sine], SR, -14, -1);
  approx(M.integratedLufs(result.channels, SR), -14, 0.4);
  const hot = M.sineWave(1000, SR, SR, 0.99);
  const limited = M.normalizeToLufs([hot, hot], SR, -3, -6);
  assert.equal(limited.limitedByCeiling, true);
  assert.ok(M.truePeakChannelsDb(limited.channels, 4) <= -5.8);
});

test("dither TPDF/noise-shaped quantizes to bit depth", () => {
  const sine = M.sineWave(440, SR, 8192, 0.5);
  for (const type of ["tpdf", "rpdf", "tpdfHighpass", "noiseShaped", "none"]) {
    const out = new M.Ditherer({ bits: 16, type, shaping: "lipshitz" }).process(sine);
    assert.ok(M.isQuantizedTo(out, 16), type);
  }
  const snr = M.quantizationSnrDb(sine, 16, "tpdf");
  assert.ok(snr > 80 && snr < 105, `snr ${snr}`);
  approx(M.theoreticalSnrDb(16), 98.09, 0.1);
  const silentDithered = new M.Ditherer({ bits: 16, type: "tpdf", seed: 5 }).process(new Float32Array(4096));
  assert.ok(M.peakOf(silentDithered) > 0);
  assert.ok(M.peakOf(silentDithered) <= 2 * M.quantizationStep(16));
});

test("sinc resampler 48k->44.1k preserves sine, length and DC", () => {
  const sine = M.sineWave(1000, SR, SR, 0.5);
  const out = M.resampleSinc(sine, SR, 44100);
  assert.equal(out.length, 44100);
  approx(M.rmsOf(out.subarray(2000, 42000)), 0.5 / Math.SQRT2, 0.01);
  approx(M.dominantFrequency(out.subarray(0, 8192), 44100).frequency, 1000, 8);
  const dc = M.resampleSinc(new Float32Array(SR).fill(0.5), SR, 32000);
  approx(dc[16000], 0.5, 0.01);
  const up = M.resampleSinc(M.sineWave(1000, 44100, 44100, 0.5), 44100, SR);
  assert.equal(up.length, SR);
  approx(M.rmsOf(up.subarray(2000, 46000)), 0.5 / Math.SQRT2, 0.01);
});

test("resampler anti-aliases above new Nyquist; linear/cubic lengths", () => {
  const high = M.sineWave(18000, SR, SR, 0.5);
  const down = M.resampleSinc(high, SR, 22050);
  assert.ok(M.rmsOf(down.subarray(2000, 20000)) < 0.05);
  assert.equal(M.resampleLinear(high, SR, 44100).length, 44100);
  assert.equal(M.resampleCubic(high, SR, 44100).length, 44100);
  const fir = M.designFirLowpass(SR, 4000, 127);
  approx(fir.reduce((a, b) => a + b, 0), 1, 1e-9);
});

test("WAV 16/24/float round-trip with metadata", () => {
  const left = M.sineWave(440, SR, 4800, 0.7);
  const right = M.sineWave(660, SR, 4800, 0.3);
  for (const [encode, bits, tol] of [
    [M.encodeWav16, 16, 1e-4],
    [M.encodeWav24, 24, 1e-6],
    [M.encodeWavFloat, 32, 1e-7],
  ]) {
    const bytes = encode([left, right], SR, { title: "sata andagi", artist: "osaka" });
    assert.ok(M.isWav(bytes));
    const decoded = M.decodeWav(bytes);
    assert.equal(decoded.sampleRate, SR);
    assert.equal(decoded.bitDepth, bits);
    assert.equal(decoded.frames, 4800);
    assert.equal(decoded.metadata.title, "sata andagi");
    assert.equal(decoded.metadata.artist, "osaka");
    for (let i = 0; i < 4800; i += 113) approx(decoded.channels[0][i], left[i], tol);
  }
  assert.throws(() => M.decodeWav(new Uint8Array([1, 2, 3])));
});

test("spectrum analyzer bands, peaks, centroid", () => {
  const analyzer = new M.SpectrumAnalyzer({ fftSize: 4096, sampleRate: SR });
  const result = analyzer.analyzeFrame(M.sineWave(1000, SR, 4096, 0.8));
  approx(result.peaks[0].freq, 1000, 25);
  assert.ok(result.centroidHz > 700 && result.centroidHz < 1400);
  const bands = analyzer.logBands(M.sineWave(1000, SR, 4096, 0.8), 1);
  const loudest = bands.reduce((a, b) => (b.totalDb > a.totalDb ? b : a));
  assert.equal(loudest.centerHz, 1000);
  const balance = M.spectralBalance(M.sineWave(100, SR, SR, 0.5), SR);
  assert.ok(balance.find((b) => b.name === "bass").db > balance.find((b) => b.name === "air").db + 20);
});

test("analyzer stats, THD, silence trim, waveform peaks", () => {
  const sine = M.sineWave(1000, SR, SR, 0.5);
  const stats = M.waveformStats(sine, SR);
  approx(stats.peakDb, -6.02, 0.05);
  approx(stats.crestDb, 3.01, 0.1);
  const thd = M.estimateThd(sine, SR, 1000);
  assert.ok(thd.thdPercent < 1, `thd ${thd.thdPercent}`);
  const distorted = Float32Array.from(sine, (v) => Math.tanh(v * 4));
  assert.ok(M.estimateThd(distorted, SR, 1000).thdPercent > thd.thdPercent + 2);
  const padded = new Float32Array(SR);
  padded.set(M.sineWave(440, SR, 4800, 0.5), 20000);
  const trimmed = M.trimSilence([padded], SR, { thresholdDb: -60 });
  assert.ok(trimmed.channels[0].length < 6000 && trimmed.channels[0].length > 4000);
  assert.equal(M.waveformPeaks(sine, 64).length, 64);
  assert.ok(M.findSilenceRegions(padded, SR).length >= 1);
});

test("saturation adds harmonics, de-esser cuts sibilance band", () => {
  const sine = M.sineWave(440, SR, SR, 0.5);
  const saturated = new M.Saturator({ sampleRate: SR, type: "tape", driveDb: 14, mix: 1 }).process(sine);
  assert.ok(M.estimateThd(saturated, SR, 440).thdPercent > 2);
  assert.ok(M.peakOf(saturated) <= 1.05);
  for (const type of ["tanh", "tube", "transistor", "foldback"]) {
    const out = new M.Saturator({ sampleRate: SR, type, driveDb: 8 }).process(sine);
    assert.ok(out.every(Number.isFinite), type);
  }
  const hiss = M.sineWave(7000, SR, SR / 2, 0.5);
  const deEsser = new M.DeEsser({ sampleRate: SR, thresholdDb: -30, reductionDb: 10 });
  const cleaned = deEsser.process(hiss);
  assert.ok(M.rmsOf(cleaned.subarray(10000)) < M.rmsOf(hiss.subarray(10000)) * 0.6);
  assert.ok(deEsser.maxReductionDb > 4);
});

test("DC/rumble filter removes offset and subsonic energy", () => {
  const withDc = Float32Array.from(M.sineWave(440, SR, SR, 0.4), (v) => v + 0.3);
  const [cleaned] = M.applyDcAndRumble([withDc], SR, { rumbleFreq: 30 });
  approx(M.dcOffsetOf(cleaned.subarray(SR / 2)), 0, 0.01);
  const [noDc] = M.removeDcOffset([withDc]);
  approx(M.dcOffsetOf(noDc), 0, 1e-6);
});

test("mastering chain streaming preset: stages, loudness, ceiling", () => {
  const input = [
    M.mixBuffers(M.sineWave(220, SR, SR * 2, 0.35), M.sineWave(4400, SR, SR * 2, 0.08)),
    M.mixBuffers(M.sineWave(220, SR, SR * 2, 0.35), M.sineWave(5500, SR, SR * 2, 0.08)),
  ];
  const result = M.masterAudio(input, SR, "streaming");
  const stageNames = result.stages.map((s) => s.name);
  for (const expected of ["dcRumbleFilter", "parametricEq", "deEsser", "saturation",
    "multibandCompressor", "compressor", "stereoWidener", "loudnessNormalize", "limiter"]) {
    assert.ok(stageNames.includes(expected), expected);
  }
  approx(result.after.integratedLufs, -14, 1.2);
  assert.ok(result.after.truePeakDb <= -0.7, `tp ${result.after.truePeakDb}`);
  assert.equal(result.channels.length, 2);
  assert.equal(result.channels[0].length, SR * 2);
});

test("presets list, gain staging, dithered export chain", () => {
  const presets = M.listPresets();
  assert.ok(presets.length >= 6);
  assert.ok(presets.some((p) => p.id === "broadcast" && p.targetLufs === -23));
  assert.throws(() => M.getPreset("nope"));
  const staged = M.gainStagingReport([M.sineWave(440, SR, 4096, 0.5)], { trim: -6, makeup: 3 });
  approx(staged.stages[0].outputPeakDb, -12.02, 0.1);
  approx(staged.stages[1].outputPeakDb, -9.02, 0.1);
  const chain = new M.MasteringChain({
    sampleRate: SR,
    config: {
      eq: [{ type: "highpass", freq: 30, q: 0.7071, gainDb: 0 }],
      limiter: { ceilingDb: -1, lookaheadMs: 1 },
      dither: { bits: 16, type: "noiseShaped", shaping: "fWeighted" },
      targetLufs: null,
    },
  });
  const result = chain.process([M.sineWave(440, SR, SR / 2, 0.5)]);
  assert.ok(M.isQuantizedTo(result.channels[0], 16));
  assert.equal(result.dither.bits, 16);
});

test("analyzeAudio full report and suggestions", () => {
  const left = M.sineWave(330, SR, SR, 0.4);
  const right = M.sineWave(330, SR, SR, 0.4);
  const analysis = M.analyzeAudio([left, right], SR);
  assert.equal(analysis.channels, 2);
  approx(analysis.correlation, 1, 1e-6);
  assert.ok(Number.isFinite(analysis.loudness.integratedLufs));
  assert.equal(analysis.spectralBalance.length, 7);
  const suggestions = M.suggestMasteringSettings(analysis);
  assert.ok(Array.isArray(suggestions));
  const meter = new M.LoudnessMeter(SR, 2);
  meter.push([left, right]);
  approx(meter.momentary(), analysis.loudness.maxMomentaryLufs, 0.5);
});

test("interleave/deinterleave and fade utilities", () => {
  const left = M.sineWave(440, SR, 1000, 0.5);
  const right = M.sineWave(880, SR, 1000, 0.25);
  const interleaved = M.interleave([left, right]);
  assert.equal(interleaved.length, 2000);
  const back = M.deinterleave(interleaved, 2);
  approx(back[0][10], left[10], 1e-7);
  approx(back[1][10], right[10], 1e-7);
  const faded = M.fadeMaster([left], SR, 5, 5)[0];
  approx(faded[0], 0, 1e-9);
  assert.ok(Math.abs(faded[faded.length - 1]) < 1e-6);
});
