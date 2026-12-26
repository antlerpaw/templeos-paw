import test from "node:test";
import assert from "node:assert/strict";
import {
  AudioGen, AudioTransformer, DiffusionMel, GriffinLimVocoder, HarmonicVocoder,
  NeuralVocoderLite, RNG, Tensor, VQVAE, VectorQuantizer,
  buildFrameDataset, cosineBetaSchedule, datasetToMel, estimatePitchAutocorr,
  fadLike, fft, griffinLim, hzToMel, ifft, istft, linearBetaSchedule,
  makeSyntheticDataset, melDistance, melFilterbank, melSpectrogram, melToHz,
  midiToFreq, muLawDecode, muLawEncode, noteNameToMidi, pitchAccuracy,
  sampleFromLogits, sataAndagiJingle, stft, synthChord, synthTone,
  templeBeepSequence, textToEmbedding, topKFilter, topPFilter,
  wavDecode, wavEncode, gradientCheck, linear, mseLoss, sinusoidalTimeEmbedding,
} from "../src/ml6/index.mjs";

const smallMel = () => {
  const clips = makeSyntheticDataset({ count: 8, sampleRate: 8000, duration: 0.32, seed: 5 });
  const items = datasetToMel(clips, { fftSize: 256, hop: 64, nMels: 16 });
  return { clips, items, frames: buildFrameDataset(items) };
};

test("FFT/IFFT roundtrip recovers signal", () => {
  const signal = Float64Array.from({ length: 64 }, (_, i) => Math.sin(i * 0.3) + 0.5 * Math.cos(i * 0.11));
  const spectrum = fft(signal);
  const back = ifft(spectrum.re, spectrum.im);
  for (let i = 0; i < signal.length; i++) assert.ok(Math.abs(back.re[i] - signal[i]) < 1e-9);
});

test("FFT of pure sine peaks at expected bin", () => {
  const n = 128;
  const bin = 8;
  const signal = Float64Array.from({ length: n }, (_, i) => Math.sin((2 * Math.PI * bin * i) / n));
  const spectrum = fft(signal);
  let best = 0;
  for (let i = 1; i < n / 2; i++) {
    if (Math.hypot(spectrum.re[i], spectrum.im[i]) > Math.hypot(spectrum.re[best], spectrum.im[best])) best = i;
  }
  assert.equal(best, bin);
});

test("STFT/ISTFT roundtrip is close", () => {
  const signal = synthTone({ sampleRate: 8000, duration: 0.25, midi: 69, envelope: false });
  const spec = stft(signal, { fftSize: 256, hop: 64 });
  const back = istft(spec, { length: signal.length });
  assert.equal(back.length, signal.length);
  let error = 0;
  for (let i = 0; i < signal.length; i++) error += (back[i] - signal[i]) ** 2;
  assert.ok(Math.sqrt(error / signal.length) < 0.02);
});

test("mel spectrogram shape and finite log-mel", () => {
  const signal = synthChord([60, 64, 67], { sampleRate: 8000, duration: 0.32 });
  const mel = melSpectrogram(signal, { sampleRate: 8000, fftSize: 256, hop: 64, nMels: 24 });
  assert.ok(mel.frames > 10);
  assert.equal(mel.logMel[0].length, 24);
  assert.ok(mel.logMel.flat().every(Number.isFinite));
});

test("hz/mel conversion roundtrip", () => {
  for (const hz of [100, 440, 1000, 4000]) assert.ok(Math.abs(melToHz(hzToMel(hz)) - hz) < 1e-6);
});

test("mel filterbank rows are non-negative and peak ordered", () => {
  const { bank, points } = melFilterbank({ sampleRate: 8000, fftSize: 256, nMels: 16 });
  assert.equal(bank.length, 16);
  assert.ok(bank.flat().every((v) => v >= 0));
  for (let i = 1; i < points.length; i++) assert.ok(points[i] > points[i - 1]);
});

test("Griffin-Lim error decreases over iterations", () => {
  const signal = synthTone({ sampleRate: 8000, duration: 0.32, midi: 64, harmonics: 3 });
  const spec = stft(signal, { fftSize: 256, hop: 64 });
  const result = griffinLim(spec.mag, { fftSize: 256, hop: 64, iterations: 20, length: signal.length, seed: 3 });
  assert.equal(result.signal.length, signal.length);
  assert.ok(result.errors.at(-1) < result.errors[0], `${result.errors[0]} -> ${result.errors.at(-1)}`);
});

test("pitch estimation finds A440", () => {
  const signal = synthTone({ sampleRate: 8000, duration: 0.25, frequency: 440, envelope: false });
  const pitch = estimatePitchAutocorr(signal.slice(0, 1024), 8000);
  assert.ok(Math.abs(pitch.frequency - 440) < 15, String(pitch.frequency));
  assert.ok(pitch.confidence > 0.5);
});

test("mu-law encode/decode approximates signal", () => {
  const signal = synthTone({ sampleRate: 8000, duration: 0.1, midi: 60 });
  const tokens = muLawEncode(signal);
  assert.ok(tokens.every((t) => t >= 0 && t <= 255));
  const back = muLawDecode(tokens);
  let error = 0;
  for (let i = 0; i < signal.length; i++) error += (back[i] - signal[i]) ** 2;
  assert.ok(Math.sqrt(error / signal.length) < 0.03);
});

test("WAV encode/decode roundtrip", () => {
  const signal = synthTone({ sampleRate: 8000, duration: 0.1, midi: 72 });
  const wav = wavEncode(signal, 8000);
  assert.equal(String.fromCharCode(...wav.slice(0, 4)), "RIFF");
  const decoded = wavDecode(wav);
  assert.equal(decoded.sampleRate, 8000);
  assert.equal(decoded.signal.length, signal.length);
  assert.ok(Math.abs(decoded.signal[100] - signal[100]) < 0.001);
});

test("synthetic clips: jingle, beeps, notes", () => {
  assert.ok(sataAndagiJingle({ sampleRate: 8000 }).length > 8000);
  assert.ok(templeBeepSequence({ sampleRate: 8000, seed: 2 }).length > 1000);
  assert.equal(noteNameToMidi("A4"), 69);
  assert.ok(Math.abs(midiToFreq(69) - 440) < 1e-9);
});

test("autograd gradient check for linear+mse", () => {
  const rng = new RNG(9);
  const weight = Tensor.xavier(4, 3, rng);
  const x = Tensor.from2D([[1, 0.5, -0.2, 0.3], [0.1, -0.4, 0.8, 0.2]]);
  const target = new Float64Array(6).fill(0.25);
  const check = gradientCheck(() => mseLoss(linear(x, weight), target), weight, 5);
  assert.ok(check.error < 1e-4, JSON.stringify(check));
});

test("VQ quantizer picks nearest code and reports usage", () => {
  const quantizer = new VectorQuantizer({ codebookSize: 8, latentDim: 4, seed: 4 });
  const vector = quantizer.codeVector(3);
  assert.equal(quantizer.nearestIndex(vector).index, 3);
  const stats = quantizer.usageStats([0, 1, 2, 3, 0, 1]);
  assert.equal(stats.usedCodes, 4);
  assert.ok(stats.perplexity > 1);
});

test("VQ-VAE encode/decode shapes and token range", () => {
  const { frames } = smallMel();
  const model = new VQVAE({ inputDim: 16, hiddenDim: 24, latentDim: 8, codebookSize: 32, seed: 6 });
  const input = frames.sequences[0].frames;
  const encoded = model.encode(input);
  assert.equal(encoded.indices.length, Math.ceil(input.length / 2));
  assert.ok(encoded.indices.every((t) => t >= 0 && t < 32));
  const decoded = model.decodeTokens(encoded.indices, input.length);
  assert.equal(decoded.length, input.length);
  assert.equal(decoded[0].length, 16);
});

test("VQ-VAE training reduces reconstruction loss and uses codes", () => {
  const { frames } = smallMel();
  const model = new VQVAE({ inputDim: 16, hiddenDim: 32, latentDim: 8, codebookSize: 32, seed: 8, lr: 0.008 });
  const first = model.trainStep(frames.sequences[0].frames);
  const history = model.train(frames.sequences, { epochs: 14 });
  assert.ok(history.at(-1).loss < first.loss, `${first.loss} -> ${history.at(-1).loss}`);
  const tokens = model.tokenizeSequences(frames.sequences).flatMap((s) => s.tokens);
  assert.ok(model.codebookUsage([tokens]).usedCodes >= 3);
});

test("transformer forward shape and conditioning changes logits", () => {
  const model = new AudioTransformer({ vocabSize: 32, dModel: 32, nHeads: 4, nLayers: 2, condDim: 16, seed: 10 });
  const a = model.forward([1, 2, 3], "sata andagi");
  const b = model.forward([1, 2, 3], "templeos beep");
  assert.equal(a.rows, 3);
  assert.equal(a.cols, 34);
  let diff = 0;
  for (let i = 0; i < a.data.length; i++) diff += Math.abs(a.data[i] - b.data[i]);
  assert.ok(diff > 0.001);
});

test("transformer loss decreases on tiny repeated set", () => {
  const model = new AudioTransformer({ vocabSize: 16, dModel: 32, nHeads: 4, nLayers: 2, condDim: 16, seed: 12, lr: 0.01 });
  const sequences = [
    { tokens: [1, 2, 3, 4, 1, 2, 3, 4], prompt: "beep" },
    { tokens: [5, 6, 7, 5, 6, 7, 5, 6], prompt: "jingle" },
  ];
  const before = model.lossForSequence(sequences[0].tokens, "beep").loss.item();
  model.train(sequences, { epochs: 30 });
  const after = model.lossForSequence(sequences[0].tokens, "beep").loss.item();
  assert.ok(after < before, `${before} -> ${after}`);
});

test("transformer KV-cache generation matches greedy full generation prefix behavior", () => {
  const model = new AudioTransformer({ vocabSize: 16, dModel: 32, nHeads: 4, nLayers: 2, condDim: 16, seed: 13 });
  const cached = model.generateWithCache({ prompt: "paw", maxNewTokens: 10, greedy: true });
  const plain = model.generate({ prompt: "paw", maxNewTokens: 10, greedy: true });
  assert.equal(cached.length, 10);
  assert.deepEqual(cached, plain);
});

test("sampling filters: top-k/top-p and temperature", () => {
  const logits = Float64Array.from([0, 5, 1, 2, -1]);
  const topK = topKFilter(logits, 2);
  assert.ok(topK[0] < -1e8 && topK[1] === 5);
  const topP = topPFilter(logits, 0.5);
  assert.ok(topP[1] === 5);
  const rng = new RNG(1);
  for (let i = 0; i < 20; i++) {
    const token = sampleFromLogits(logits, { rng, temperature: 0.7, topK: 2, topP: 0.95 });
    assert.ok(token === 1 || token === 3);
  }
});

test("text embedding is deterministic and semantic-ish", () => {
  const a = textToEmbedding("sata andagi jingle", 16);
  const b = textToEmbedding("sata andagi jingle", 16);
  assert.deepEqual(Array.from(a), Array.from(b));
  const embedderSimilarity = (x, y) => x.reduce((s, v, i) => s + v * y[i], 0);
  assert.ok(embedderSimilarity(a, textToEmbedding("sata andagi song", 16)) > embedderSimilarity(a, textToEmbedding("drum noise xyz", 16)));
});

test("diffusion schedules are valid", () => {
  for (const betas of [linearBetaSchedule(50), cosineBetaSchedule(50)]) {
    assert.equal(betas.length, 50);
    assert.ok(Array.from(betas).every((b) => b > 0 && b < 1));
  }
  const embedding = sinusoidalTimeEmbedding(10, 16);
  assert.equal(embedding.length, 16);
  assert.ok(Array.from(embedding).every(Number.isFinite));
});

test("diffusion qSample at t=0 stays close, late t is noisier", () => {
  const model = new DiffusionMel({ melDim: 8, timesteps: 50, hiddenDim: 24, condDim: 8, seed: 14 });
  const clean = Array.from({ length: 6 }, () => new Array(8).fill(0.5));
  const early = model.qSample(clean, 0).noisy;
  const late = model.qSample(clean, 49).noisy;
  assert.ok(melDistance(clean, early) < melDistance(clean, late));
});

test("diffusion training step finite and DDIM sample shape", () => {
  const { frames } = smallMel();
  const model = new DiffusionMel({ melDim: 16, timesteps: 40, hiddenDim: 32, condDim: 16, seed: 15, lr: 0.005 });
  const record = model.trainStep(frames.sequences[0].frames, "jingle");
  assert.ok(Number.isFinite(record.loss));
  const sample = model.sample({ frames: 12, steps: 6, method: "ddim", prompt: "jingle", guidanceScale: 2 });
  assert.equal(sample.length, 12);
  assert.equal(sample[0].length, 16);
  assert.ok(sample.flat().every(Number.isFinite));
});

test("diffusion DDPM sample shape and CFG path", () => {
  const model = new DiffusionMel({ melDim: 8, timesteps: 20, hiddenDim: 24, condDim: 8, seed: 16 });
  const sample = model.sample({ frames: 5, steps: 5, method: "ddpm", prompt: "beep", guidanceScale: 3 });
  assert.equal(sample.length, 5);
  assert.equal(sample[0].length, 8);
});

test("vocoders produce finite waveforms of requested length", () => {
  const { items } = smallMel();
  const logMel = items[0].logMel;
  const gl = new GriffinLimVocoder({ sampleRate: 8000, fftSize: 256, hop: 64, nMels: 16, iterations: 6 });
  const harmonic = new HarmonicVocoder({ sampleRate: 8000, hop: 64, nMels: 16 });
  const neural = new NeuralVocoderLite({ melDim: 16, hiddenDim: 24, hop: 64 });
  for (const waveform of [gl.synthesize(logMel), harmonic.synthesize(logMel), neural.synthesize(logMel)]) {
    assert.equal(waveform.length, logMel.length * 64);
    assert.ok(Array.from(waveform).every(Number.isFinite));
  }
});

test("neural vocoder training step reduces or keeps finite loss", () => {
  const { clips, items } = smallMel();
  const vocoder = new NeuralVocoderLite({ melDim: 16, hiddenDim: 32, hop: 64, lr: 0.005 });
  const first = vocoder.trainStep(items[0].logMel, clips[0].waveform);
  let last = first;
  for (let i = 0; i < 12; i++) last = vocoder.trainStep(items[0].logMel, clips[0].waveform);
  assert.ok(Number.isFinite(last.loss));
  assert.ok(last.loss < first.loss, `${first.loss} -> ${last.loss}`);
});

test("metrics: mel distance, pitch accuracy, FAD-like", () => {
  const frames = [[0, 1], [1, 0], [0.5, 0.5]];
  assert.equal(melDistance(frames, frames), 0);
  assert.ok(melDistance(frames, [[1, 0], [0, 1], [0, 0]]) > 0);
  assert.equal(pitchAccuracy([440, 220], [442, 219], 50), 1);
  assert.ok(fadLike([frames], [frames]) < 1e-6);
  assert.ok(fadLike([frames], [[[3, 3], [4, 4], [5, 5]]]) > 0.1);
});

test("dataset pipeline shapes", () => {
  const { clips, items, frames } = smallMel();
  assert.equal(clips.length, 8);
  assert.equal(items.length, 8);
  assert.equal(frames.frameDim, 16);
  assert.equal(frames.sequences[0].frames[0].length, 16);
  assert.ok(clips.every((clip) => clip.prompt.length > 0));
});

test("AudioGen end-to-end tiny train, generate, checkpoint roundtrip", () => {
  const model = new AudioGen({
    sampleRate: 8000, duration: 0.32, nMels: 16, hiddenDim: 24, latentDim: 8,
    codebookSize: 32, dModel: 32, nHeads: 4, nLayers: 1, condDim: 16,
    diffusionSteps: 30, diffusionHiddenDim: 32, seed: 99,
  });
  model.prepareDataset({ count: 8 });
  model.trainVQVAE({ epochs: 5 });
  model.trainTransformer({ epochs: 6 });
  model.trainDiffusion({ epochs: 3 });
  const generated = model.generateFromPrompt("sata andagi jingle cute", {
    maxNewTokens: 12, griffinLimIterations: 5, temperature: 0.8,
  });
  assert.equal(generated.tokens.length, 12);
  assert.ok(generated.waveform.length > 0);
  assert.equal(String.fromCharCode(...generated.wav.slice(0, 4)), "RIFF");
  const diffusionSample = model.generateDiffusion("templeos beep", { frames: 10, steps: 5, griffinLimIterations: 4 });
  assert.equal(diffusionSample.logMel.length, 10);
  const restored = AudioGen.fromCheckpoint(model.checkpointJSON());
  assert.equal(restored.config.codebookSize, 32);
  const regenerated = restored.generateFromPrompt("sata andagi jingle cute", {
    maxNewTokens: 6, griffinLimIterations: 3, greedy: true,
  });
  assert.equal(regenerated.tokens.length, 6);
  assert.ok(restored.summary().vqvaeSteps > 0);
});
