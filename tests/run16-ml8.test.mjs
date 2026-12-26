import test from 'node:test';
import assert from 'node:assert/strict';
import {
  Rng, FrontEnd, preEmphasis, fft, ifft, melFilterbank, hzToMel, melToHz,
  computeDeltas, appendDeltas, cepstralMeanVarianceNormalization, estimatePitch,
  EnergyVad, GaussianVad, trimSilence, NGramLM, ctcLoss, ctcLossAndGradient,
  greedyDecode, beamSearchDecode, forcedAlignment, collapsePath,
  Mlp, GruCell, AcousticCtcModel, Adam,
  DiagonalGaussian, GaussianMixture, HmmGmm, PhoneHmmSet, kMeans,
  Lexicon, graphemeToPhoneme, defaultLexicon, syllabify,
  wordErrorRate, characterErrorRate, corpusErrorRate, formatAlignment, bleuScore,
  addNoise, speedPerturb, specAugment, AugmentPipeline, pinkNoise,
  FormantSynthesizer, generateSyntheticDataset,
  serializeCheckpoint, deserializeCheckpoint, CheckpointManager,
  SpeechRecognizer, trainSyntheticRecognizer,
} from '../src/ml8/index.mjs';

test('rng is deterministic and gaussian is sane', () => {
  const a = new Rng(42);
  const b = new Rng(42);
  for (let i = 0; i < 20; i++) assert.equal(a.float(), b.float());
  const rng = new Rng(1);
  let sum = 0;
  const n = 4000;
  for (let i = 0; i < n; i++) sum += rng.gaussian(2, 0.5);
  assert.ok(Math.abs(sum / n - 2) < 0.05);
});

test('pre-emphasis and fft roundtrip', () => {
  const signal = Float64Array.from([0, 1, 1, 1]);
  const emphasized = preEmphasis(signal, 0.97);
  assert.ok(Math.abs(emphasized[1] - 1) < 1e-9);
  assert.ok(Math.abs(emphasized[2] - 0.03) < 1e-9);
  const input = Float64Array.from([1, 2, 3, 4, 0, 0, 0, 0]);
  const spectrum = fft(input);
  const back = ifft(spectrum.real, spectrum.imag);
  for (let i = 0; i < input.length; i++) assert.ok(Math.abs(back.real[i] - input[i]) < 1e-9);
});

test('fft of pure sine peaks at right bin', () => {
  const n = 256;
  const bin = 16;
  const signal = new Float64Array(n);
  for (let i = 0; i < n; i++) signal[i] = Math.sin((2 * Math.PI * bin * i) / n);
  const spectrum = fft(signal);
  let best = 0;
  let bestMag = -1;
  for (let i = 0; i < n / 2; i++) {
    const mag = spectrum.real[i] ** 2 + spectrum.imag[i] ** 2;
    if (mag > bestMag) { bestMag = mag; best = i; }
  }
  assert.equal(best, bin);
});

test('mel scale roundtrip and filterbank shape', () => {
  for (const freq of [100, 500, 1000, 4000, 8000]) {
    assert.ok(Math.abs(melToHz(hzToMel(freq)) - freq) < 1e-6);
  }
  const bank = melFilterbank({ sampleRate: 16000, fftSize: 512, numMelBins: 26 });
  assert.equal(bank.filters.length, 26);
  assert.equal(bank.filters[0].length, 257);
  for (const filter of bank.filters) assert.ok(Math.max(...filter) > 0);
});

test('frontend logmel and mfcc dimensions', () => {
  const synth = new FormantSynthesizer({ seed: 3 });
  const signal = synth.synthesizeText('ala kot');
  assert.ok(signal.length > 4000);
  const frontEnd = new FrontEnd({ sampleRate: 16000 });
  const logMel = frontEnd.logMel(signal);
  const mfcc = frontEnd.mfcc(signal);
  assert.equal(logMel[0].length, 26);
  assert.equal(mfcc[0].length, 13);
  assert.ok(logMel.length > 20);
  for (const row of mfcc) for (const v of row) assert.ok(Number.isFinite(v));
});

test('different vowels give different mfcc', () => {
  const frontEnd = new FrontEnd({});
  const synth = new FormantSynthesizer({ seed: 5, basePitch: 120 });
  const meanMfcc = (phone) => {
    const signal = synth.synthesizePhones([phone, phone, phone]);
    const frames = frontEnd.mfcc(signal);
    const mean = new Float64Array(13);
    for (const row of frames) for (let d = 0; d < 13; d++) mean[d] += row[d] / frames.length;
    return mean;
  };
  const a = meanMfcc('a');
  const i = meanMfcc('i');
  let distance = 0;
  for (let d = 1; d < 13; d++) distance += (a[d] - i[d]) ** 2;
  assert.ok(Math.sqrt(distance) > 1);
});

test('deltas of ramp are constant, appendDeltas triples dim', () => {
  const features = [];
  for (let t = 0; t < 10; t++) features.push(Float64Array.from([t, 2 * t]));
  const deltas = computeDeltas(features, 2);
  assert.ok(Math.abs(deltas[5][0] - 1) < 1e-9);
  assert.ok(Math.abs(deltas[5][1] - 2) < 1e-9);
  const appended = appendDeltas(features, 2);
  assert.equal(appended[0].length, 6);
});

test('cmvn yields zero mean unit variance', () => {
  const rng = new Rng(9);
  const features = [];
  for (let t = 0; t < 100; t++) features.push(Float64Array.from([rng.gaussian(5, 2), rng.gaussian(-3, 0.5)]));
  const normalized = cepstralMeanVarianceNormalization(features);
  for (let d = 0; d < 2; d++) {
    let mean = 0;
    for (const row of normalized) mean += row[d] / normalized.length;
    assert.ok(Math.abs(mean) < 1e-9);
  }
});

test('pitch estimation finds 120 Hz', () => {
  const sampleRate = 16000;
  const frame = new Float64Array(1024);
  for (let i = 0; i < frame.length; i++) {
    frame[i] = Math.sin((2 * Math.PI * 120 * i) / sampleRate)
      + 0.5 * Math.sin((2 * Math.PI * 240 * i) / sampleRate);
  }
  const result = estimatePitch(frame, sampleRate);
  assert.ok(Math.abs(result.frequency - 120) < 8, `got ${result.frequency}`);
  assert.ok(result.confidence > 0.5);
});

test('energy VAD finds speech burst in silence', () => {
  const sampleRate = 16000;
  const signal = new Float64Array(sampleRate);
  const rng = new Rng(2);
  for (let i = 0; i < signal.length; i++) signal[i] = rng.gaussian(0, 0.001);
  for (let i = 4000; i < 10000; i++) signal[i] += 0.5 * Math.sin((2 * Math.PI * 200 * i) / sampleRate);
  const vad = new EnergyVad();
  const segments = vad.segments(signal, sampleRate);
  assert.ok(segments.length >= 1);
  assert.ok(segments[0].startSec < 0.4);
  assert.ok(segments[segments.length - 1].endSec > 0.5);
  const trimmed = trimSilence(signal, sampleRate, 50);
  assert.ok(trimmed.signal.length < signal.length);
  assert.ok(trimmed.signal.length > 4000);
});

test('gaussian VAD fits and smooths', () => {
  const rng = new Rng(4);
  const energies = [];
  for (let i = 0; i < 50; i++) energies.push(rng.gaussian(-50, 2));
  for (let i = 0; i < 50; i++) energies.push(rng.gaussian(-18, 3));
  const vad = new GaussianVad();
  vad.fit(energies);
  assert.ok(vad.speechMean > vad.noiseMean);
  assert.ok(vad.posterior(-18) > 0.9);
  assert.ok(vad.posterior(-50) < 0.1);
  const labels = vad.smoothLabels(energies);
  const speechInSecondHalf = labels.slice(55).filter(Boolean).length;
  assert.ok(speechInSecondHalf > 35);
});

test('n-gram LM learns word order and perplexity', () => {
  const lm = new NGramLM(3);
  const corpus = [
    'ala ma kota', 'ala ma psa', 'kot ma mleko', 'ala ma kota',
    'pies ma kość', 'ala ma kota', 'kot pije mleko',
  ];
  lm.train(corpus);
  assert.ok(lm.probability('kota', ['ala', 'ma']) > lm.probability('mleko', ['ala', 'ma']));
  const seenPpl = lm.perplexity(['ala ma kota']);
  const unseenPpl = lm.perplexity(['mleko kota ala']);
  assert.ok(seenPpl < unseenPpl);
  const restored = NGramLM.fromJSON(JSON.parse(JSON.stringify(lm.toJSON())));
  assert.ok(Math.abs(restored.probability('kota', ['ala', 'ma'])
    - lm.probability('kota', ['ala', 'ma'])) < 1e-12);
});

test('CTC loss is low for peaked correct path', () => {
  const vocab = 4;
  const makeLogits = (path) => path.map((token) => {
    const row = new Float64Array(vocab).fill(-6);
    row[token] = 6;
    return row;
  });
  const good = ctcLoss(makeLogits([0, 1, 1, 0, 2, 2, 0]), [1, 2]);
  const bad = ctcLoss(makeLogits([0, 3, 3, 0, 3, 3, 0]), [1, 2]);
  assert.ok(good < 0.1, `good=${good}`);
  assert.ok(bad > good + 2);
  assert.deepEqual(collapsePath([0, 1, 1, 0, 1, 2, 2, 0]), [1, 1, 2]);
});

test('CTC gradient matches numeric gradient', () => {
  const rng = new Rng(12);
  const frames = 6;
  const vocab = 4;
  const logits = [];
  for (let t = 0; t < frames; t++) logits.push(rng.fillGaussian(vocab, 0, 0.7));
  const label = [1, 2];
  const { gradient } = ctcLossAndGradient(logits, label, 0);
  const eps = 1e-6;
  for (const [t, v] of [[0, 1], [2, 2], [4, 0], [5, 3]]) {
    const original = logits[t][v];
    logits[t][v] = original + eps;
    const plus = ctcLoss(logits, label, 0);
    logits[t][v] = original - eps;
    const minus = ctcLoss(logits, label, 0);
    logits[t][v] = original;
    const numeric = (plus - minus) / (2 * eps);
    assert.ok(Math.abs(numeric - gradient[t][v]) < 1e-4, `t=${t} v=${v} numeric=${numeric} analytic=${gradient[t][v]}`);
  }
});

test('greedy and beam decoding recover tokens, LM helps beam', () => {
  const vocab = 5;
  const path = [0, 1, 1, 0, 2, 0, 3, 3, 0];
  const logits = path.map((token) => {
    const row = new Float64Array(vocab).fill(-4);
    row[token] = 4;
    row[(token + 1) % vocab] = 3.4;
    return row;
  });
  const greedy = greedyDecode(logits);
  assert.deepEqual(greedy.tokens, [1, 2, 3]);
  const beam = beamSearchDecode(logits, { beamWidth: 8 });
  assert.deepEqual(beam[0].tokens, [1, 2, 3]);
  const lm = new NGramLM(2);
  lm.train([['a', 'b', 'c'], ['a', 'b', 'c'], ['a', 'b', 'd']]);
  const names = ['<blank>', 'a', 'b', 'c', 'd'];
  const beamLm = beamSearchDecode(logits, {
    beamWidth: 8, lm, lmWeight: 1, idToToken: (id) => names[id],
  });
  assert.deepEqual(beamLm[0].tokens, [1, 2, 3]);
});

test('forced alignment segments cover label in order', () => {
  const vocab = 4;
  const path = [0, 1, 1, 1, 0, 2, 2, 0, 3, 3];
  const logits = path.map((token) => {
    const row = new Float64Array(vocab).fill(-5);
    row[token] = 5;
    return row;
  });
  const alignment = forcedAlignment(logits, [1, 2, 3]);
  assert.deepEqual(alignment.segments.map((s) => s.token), [1, 2, 3]);
  assert.ok(alignment.segments[0].startFrame <= 1);
  assert.ok(alignment.segments[2].endFrame >= 9);
});

test('MLP learns XOR-like synthetic phone classes', () => {
  const rng = new Rng(20);
  const samples = [];
  const centers = [[-2, -2], [-2, 2], [2, -2], [2, 2]];
  for (let label = 0; label < 4; label++) {
    for (let i = 0; i < 40; i++) {
      samples.push({
        input: Float64Array.from([
          centers[label][0] + rng.gaussian(0, 0.4),
          centers[label][1] + rng.gaussian(0, 0.4),
        ]),
        label,
      });
    }
  }
  const mlp = new Mlp([2, 24, 4], { seed: 3 });
  const optimizer = new Adam({ learningRate: 0.01 });
  let result = null;
  for (let epoch = 0; epoch < 60; epoch++) {
    result = mlp.trainBatch(rng.shuffle(samples), optimizer);
  }
  const evaluation = mlp.evaluate(samples);
  assert.ok(evaluation.accuracy > 0.9, `acc=${evaluation.accuracy}`);
  assert.ok(result.loss < 0.5);
  const restored = Mlp.fromJSON(JSON.parse(JSON.stringify(mlp.toJSON())));
  assert.equal(restored.predict(samples[0].input), mlp.predict(samples[0].input));
});

test('GRU cell runs sequence with bounded hidden state', () => {
  const gru = new GruCell(4, 8, new Rng(6));
  const rng = new Rng(7);
  const inputs = [];
  for (let t = 0; t < 15; t++) inputs.push(rng.fillGaussian(4, 0, 0.5));
  const outputs = gru.runSequence(inputs);
  assert.equal(outputs.length, 15);
  assert.equal(outputs[0].length, 8);
  for (const value of outputs[14]) assert.ok(Math.abs(value) <= 1);
  assert.ok(gru.parameterCount() > 0);
});

test('acoustic CTC model training reduces loss on toy features', () => {
  const rng = new Rng(30);
  const featureDim = 6;
  const vocabSize = 4;
  const makeUtterance = (label) => {
    const features = [];
    for (const token of label) {
      for (let repeat = 0; repeat < 4; repeat++) {
        const row = new Float64Array(featureDim);
        row[token] = 3;
        for (let d = 0; d < featureDim; d++) row[d] += rng.gaussian(0, 0.15);
        features.push(row);
      }
      const blankRow = new Float64Array(featureDim);
      blankRow[0] = 3;
      features.push(blankRow);
    }
    return { features, label };
  };
  const dataset = [makeUtterance([1, 2]), makeUtterance([2, 3]), makeUtterance([1, 3]), makeUtterance([3, 1])];
  const model = new AcousticCtcModel({
    featureDim, vocabSize, hiddenSizes: [32], contextLeft: 1, contextRight: 1,
    learningRate: 0.01, seed: 8,
  });
  const first = model.trainEpoch(dataset, rng);
  let last = first;
  for (let epoch = 0; epoch < 40; epoch++) last = model.trainEpoch(dataset, rng);
  assert.ok(last.meanLoss < first.meanLoss * 0.6, `first=${first.meanLoss} last=${last.meanLoss}`);
  const decoded = model.decodeGreedy(dataset[0].features);
  assert.ok(Array.isArray(decoded.tokens));
});

test('diagonal gaussian and GMM EM separate clusters', () => {
  const gaussian = new DiagonalGaussian([0, 0], [1, 1]);
  assert.ok(gaussian.logPdf(Float64Array.from([0, 0])) > gaussian.logPdf(Float64Array.from([3, 3])));
  const rng = new Rng(40);
  const data = [];
  for (let i = 0; i < 60; i++) data.push(Float64Array.from([rng.gaussian(-3, 0.5), rng.gaussian(0, 0.5)]));
  for (let i = 0; i < 60; i++) data.push(Float64Array.from([rng.gaussian(3, 0.5), rng.gaussian(0, 0.5)]));
  const mixture = GaussianMixture.initialize(data, 2, rng);
  const history = mixture.fit(data, { iterations: 25 });
  assert.ok(history[history.length - 1] >= history[0] - 0.5);
  const means = mixture.components.map((c) => c.mean[0]).sort((a, b) => a - b);
  assert.ok(Math.abs(means[0] + 3) < 0.6);
  assert.ok(Math.abs(means[1] - 3) < 0.6);
  const centers = kMeans(data, 2, rng);
  assert.equal(centers.length, 2);
});

test('HMM-GMM viterbi and Baum-Welch improve likelihood', () => {
  const rng = new Rng(50);
  const makeSequence = () => {
    const observations = [];
    for (let t = 0; t < 12; t++) observations.push(Float64Array.from([rng.gaussian(-3, 0.6)]));
    for (let t = 0; t < 12; t++) observations.push(Float64Array.from([rng.gaussian(3, 0.6)]));
    return observations;
  };
  const sequences = [makeSequence(), makeSequence(), makeSequence()];
  const hmm = new HmmGmm({ numStates: 2, stateNames: ['low', 'high'], selfLoop: 0.85 });
  hmm.initializeEmissions(sequences[0], 1, rng);
  const corpusLl = () => sequences.reduce((acc, seq) => acc + hmm.forward(seq).logLikelihood, 0);
  const before = corpusLl();
  const history = hmm.baumWelch(sequences, { iterations: 12 });
  const after = corpusLl();
  assert.ok(after > before, `before=${before} after=${after}`);
  assert.ok(history[history.length - 1] > history[0]);
  assert.ok(history.length === 12);
  const decoded = hmm.viterbi(sequences[0]);
  assert.equal(decoded.path.length, 24);
  assert.equal(decoded.path[2], 0);
  assert.equal(decoded.path[21], 1);
  const restored = HmmGmm.fromJSON(JSON.parse(JSON.stringify(hmm.toJSON())));
  assert.ok(Math.abs(restored.forward(sequences[0]).logLikelihood
    - hmm.forward(sequences[0]).logLikelihood) < 1e-6);
});

test('phone HMM set aligns phone sequence', () => {
  const lexicon = defaultLexicon();
  const phones = ['a', 'k', 'o'];
  const phoneSet = new PhoneHmmSet(phones, 3);
  const rng = new Rng(60);
  for (const phone of phones) {
    const model = phoneSet.models.get(phone);
    const center = phone === 'a' ? -2 : phone === 'k' ? 0 : 2;
    const observations = [];
    for (let t = 0; t < 30; t++) observations.push(Float64Array.from([center + rng.gaussian(0, 0.4)]));
    model.initializeEmissions(observations, 1, rng);
  }
  const observations = [];
  for (const center of [-2, 0, 2]) {
    for (let t = 0; t < 10; t++) observations.push(Float64Array.from([center + rng.gaussian(0, 0.3)]));
  }
  const alignment = phoneSet.align(phones, observations);
  assert.deepEqual(alignment.segments.map((s) => s.phone), phones);
  assert.ok(lexicon.vocabSize > 20);
});

test('lexicon G2P, trie and syllabification', () => {
  assert.deepEqual(graphemeToPhoneme('szkoła').slice(0, 2), ['sh', 'k']);
  assert.ok(graphemeToPhoneme('kot').includes('o'));
  assert.equal(graphemeToPhoneme('chleb')[0], 'h');
  const lexicon = new Lexicon();
  lexicon.addWords(['kot', 'koty', 'pies', 'dom']);
  assert.ok(lexicon.has('kot'));
  const kotPhones = lexicon.lookup('kot')[0];
  assert.ok(lexicon.trie.hasPrefix(kotPhones.slice(0, 2)));
  assert.ok(lexicon.trie.wordsForPhones(kotPhones).includes('kot'));
  assert.ok(lexicon.nearestWords(kotPhones, 1)[0].word === 'kot');
  const syllables = syllabify(lexicon.lookup('osaka')[0]);
  assert.ok(syllables.length >= 2);
  const restored = Lexicon.fromText(lexicon.toText());
  assert.deepEqual(restored.lookup('kot'), lexicon.lookup('kot'));
});

test('WER CER alignment and corpus metrics', () => {
  const wer = wordErrorRate('ala ma kota', 'ala ma psa');
  assert.equal(wer.substitutions, 1);
  assert.ok(Math.abs(wer.wer - 1 / 3) < 1e-9);
  const deletion = wordErrorRate('ala ma kota', 'ala kota');
  assert.equal(deletion.deletions, 1);
  const insertion = wordErrorRate('ala kota', 'ala ma kota');
  assert.equal(insertion.insertions, 1);
  const cer = characterErrorRate('kot', 'kit');
  assert.equal(cer.substitutions, 1);
  assert.ok(Math.abs(cer.cer - 1 / 3) < 1e-9);
  const corpus = corpusErrorRate([
    { reference: 'ala ma kota', hypothesis: 'ala ma kota' },
    { reference: 'kot pije mleko', hypothesis: 'kot mleko' },
  ]);
  assert.equal(corpus.errors, 1);
  assert.equal(corpus.sentenceAccuracy, 0.5);
  assert.ok(formatAlignment('ala ma kota', 'ala kota').includes('WER'));
  assert.ok(bleuScore('ala ma kota', 'ala ma kota') > 0.9);
});

test('augmentation: noise SNR, speed, specaugment', () => {
  const rng = new Rng(70);
  const signal = new Float64Array(16000);
  for (let i = 0; i < signal.length; i++) signal[i] = 0.5 * Math.sin((2 * Math.PI * 220 * i) / 16000);
  const noisy = addNoise(signal, 10, rng);
  let signalPower = 0;
  let noisePower = 0;
  for (let i = 0; i < signal.length; i++) {
    signalPower += signal[i] ** 2;
    noisePower += (noisy[i] - signal[i]) ** 2;
  }
  const measuredSnr = 10 * Math.log10(signalPower / noisePower);
  assert.ok(Math.abs(measuredSnr - 10) < 1.5, `snr=${measuredSnr}`);
  assert.ok(speedPerturb(signal, 1.1).length < signal.length);
  assert.ok(speedPerturb(signal, 0.9).length > signal.length);
  assert.equal(pinkNoise(1000, rng).length, 1000);
  const features = [];
  for (let t = 0; t < 40; t++) features.push(new Float64Array(26).fill(t));
  const masked = specAugment(features, { rng, freqMasks: 2, timeMasks: 2, maxFreqWidth: 5, maxTimeWidth: 5 });
  assert.equal(masked.length, 40);
  assert.equal(masked[0].length, 26);
  const pipeline = new AugmentPipeline({ seed: 1 });
  const augmented = pipeline.augmentWaveform(signal);
  assert.ok(augmented.signal.length > 0);
  assert.ok(Array.isArray(augmented.applied));
});

test('formant synthesizer produces labeled dataset', () => {
  const dataset = generateSyntheticDataset({ count: 6, wordsPerUtterance: 2, seed: 11 });
  assert.equal(dataset.length, 6);
  for (const item of dataset) {
    assert.ok(item.signal.length > 2000);
    assert.equal(item.phoneIds.length, item.phones.length);
    assert.equal(item.words.length, 2);
    let peak = 0;
    for (const value of item.signal) peak = Math.max(peak, Math.abs(value));
    assert.ok(peak <= 1.01);
    assert.ok(peak > 0.1);
  }
});

test('checkpoint roundtrip preserves acoustic model', () => {
  const recognizer = new SpeechRecognizer({ hiddenSizes: [16], seed: 2 });
  const lm = new NGramLM(2);
  lm.train(['ala kot', 'kot dom']);
  const serialized = serializeCheckpoint({
    epoch: 3,
    metrics: { loss: 1.25 },
    acousticModel: recognizer.acousticModel,
    languageModel: lm,
    lexicon: recognizer.lexicon,
  });
  const restored = deserializeCheckpoint(JSON.parse(JSON.stringify(serialized)));
  assert.equal(restored.epoch, 3);
  assert.ok(restored.acousticModel !== null);
  assert.ok(restored.languageModel.probability('kot', ['ala']) > 0);
  const manager = new CheckpointManager({ keepBest: 2 });
  manager.consider({ epoch: 1, metrics: { loss: 2 } });
  manager.consider({ epoch: 2, metrics: { loss: 1 } });
  manager.consider({ epoch: 3, metrics: { loss: 3 } });
  assert.equal(manager.best().epoch, 2);
  assert.equal(manager.summary().length, 2);
});

test('end-to-end synthetic training pipeline runs and transcribes', () => {
  const { recognizer, history, trainData } = trainSyntheticRecognizer({
    trainCount: 16,
    epochs: 4,
    hiddenSizes: [32, 32],
    words: ['ala', 'kot', 'dom', 'las'],
    seed: 99,
  });
  assert.equal(history.length, 4);
  for (const entry of history) assert.ok(Number.isFinite(entry.meanLoss));
  assert.ok(history[history.length - 1].meanLoss < history[0].meanLoss + 5);
  const result = recognizer.transcribe(trainData[0].signal);
  assert.ok(Array.isArray(result.phones));
  assert.ok(result.numFrames > 10);
  assert.ok(result.durationSec > 0.1);
  const evaluation = recognizer.evaluate(trainData.slice(0, 4));
  assert.ok(evaluation.wer >= 0);
  assert.ok(evaluation.per >= 0);
  const alignment = recognizer.align(trainData[0].signal, trainData[0].text);
  assert.ok(alignment.segments.length > 0);
});
