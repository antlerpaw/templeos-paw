import { FrontEnd } from './dsp.mjs';
import { EnergyVad, trimSilence } from './vad.mjs';
import { AcousticCtcModel } from './acoustic.mjs';
import { defaultLexicon } from './lexicon.mjs';
import { NGramLM } from './lm.mjs';
import { generateSyntheticDataset, FormantSynthesizer } from './synth.mjs';
import { AugmentPipeline } from './augment.mjs';
import { wordErrorRate, characterErrorRate, phoneErrorRate, corpusErrorRate } from './metrics.mjs';
import { forcedAlignment, tokenConfidences } from './ctc.mjs';
import { Rng } from './rng.mjs';
export class SpeechRecognizer {
  constructor(options = {}) {
    this.sampleRate = options.sampleRate ?? 16000;
    this.frontEnd = options.frontEnd ?? new FrontEnd({
      sampleRate: this.sampleRate,
      numMelBins: options.numMelBins ?? 26,
      numMfcc: options.numMfcc ?? 13,
    });
    this.featureKind = options.featureKind ?? 'mfcc';
    this.lexicon = options.lexicon ?? defaultLexicon();
    this.languageModel = options.languageModel ?? null;
    this.vad = options.vad ?? new EnergyVad();
    const featureDim = this.featureKind === 'logmel'
      ? this.frontEnd.config.numMelBins
      : this.frontEnd.config.numMfcc;
    this.featureDim = featureDim;
    this.acousticModel = options.acousticModel ?? new AcousticCtcModel({
      featureDim,
      vocabSize: this.lexicon.vocabSize,
      blank: this.lexicon.phoneToId.get('sil'),
      hiddenSizes: options.hiddenSizes ?? [64, 64],
      contextLeft: options.contextLeft ?? 2,
      contextRight: options.contextRight ?? 2,
      learningRate: options.learningRate ?? 0.005,
      seed: options.seed ?? 2024,
    });
    this.blank = this.acousticModel.blank;
  }
  extractFeatures(signal) {
    if (this.featureKind === 'logmel') {
      return this.frontEnd.logMel(signal);
    }
    return this.frontEnd.mfcc(signal);
  }
  prepareUtterance(signal, options = {}) {
    let working = signal;
    let trimInfo = null;
    if (options.trimSilence) {
      trimInfo = trimSilence(signal, this.sampleRate, options.padMs ?? 80);
      if (trimInfo.signal.length > 0) {
        working = trimInfo.signal;
      }
    }
    const features = this.extractFeatures(working);
    const segments = options.vad ? this.vad.segments(working, this.sampleRate) : [];
    return { signal: working, features, segments, trimInfo };
  }
  transcribe(signal, options = {}) {
    const prepared = this.prepareUtterance(signal, options);
    const beamWidth = options.beamWidth ?? 10;
    let phoneIds;
    let score;
    if (beamWidth <= 1) {
      const greedy = this.acousticModel.decodeGreedy(prepared.features);
      phoneIds = greedy.tokens;
      score = greedy.score;
    } else {
      const hypotheses = this.acousticModel.decodeBeam(prepared.features, {
        beamWidth,
        lm: options.useLanguageModel && this.languageModel ? this.languageModel : null,
        lmWeight: options.lmWeight ?? 0.4,
        idToToken: (id) => this.lexicon.idToPhone[id],
      });
      phoneIds = hypotheses[0]?.tokens ?? [];
      score = hypotheses[0]?.score ?? -Infinity;
    }
    const phones = this.lexicon.idsToPhones(phoneIds).filter((phone) => phone !== 'sil');
    const words = this.phonesToWords(phones);
    const logits = this.acousticModel.logits(prepared.features);
    const confidences = phoneIds.length > 0
      ? tokenConfidences(logits, phoneIds, this.blank)
      : [];
    const meanConfidence = confidences.length > 0
      ? confidences.reduce((acc, item) => acc + item.confidence, 0) / confidences.length
      : 0;
    return {
      text: words.join(' '),
      words,
      phones,
      phoneIds,
      score,
      confidence: meanConfidence,
      tokenConfidences: confidences,
      numFrames: prepared.features.length,
      segments: prepared.segments,
      durationSec: signal.length / this.sampleRate,
    };
  }
  phonesToWords(phones) {
    if (phones.length === 0) {
      return [];
    }
    const words = [];
    let remaining = [...phones];
    let guard = 0;
    while (remaining.length > 0 && guard < 100) {
      guard++;
      let bestWord = null;
      let bestLength = 0;
      let bestDistance = Infinity;
      for (const [word, variants] of this.lexicon.entries.entries()) {
        for (const variant of variants) {
          const length = variant.phones.length;
          if (length === 0 || length > remaining.length + 1) {
            continue;
          }
          const slice = remaining.slice(0, length);
          let distance = 0;
          for (let i = 0; i < Math.max(slice.length, length); i++) {
            if (slice[i] !== variant.phones[i]) {
              distance++;
            }
          }
          const normalized = distance / length;
          if (normalized < bestDistance || (normalized === bestDistance && length > bestLength)) {
            bestDistance = normalized;
            bestWord = word;
            bestLength = length;
          }
        }
      }
      if (bestWord === null || bestDistance > 0.6) {
        break;
      }
      words.push(bestWord);
      remaining = remaining.slice(Math.max(1, bestLength));
    }
    return words;
  }
  align(signal, text) {
    const words = text.toLowerCase().split(/\s+/).filter((word) => word.length > 0);
    const phoneIds = this.lexicon.wordsToIds(words, false);
    const features = this.extractFeatures(signal);
    const logits = this.acousticModel.logits(features);
    const alignment = forcedAlignment(logits, phoneIds, this.blank);
    const frameShiftSec = this.frontEnd.frameShift / this.sampleRate;
    const segments = alignment.segments.map((segment) => ({
      phone: this.lexicon.idToPhone[segment.token],
      startFrame: segment.startFrame,
      endFrame: segment.endFrame,
      startSec: segment.startFrame * frameShiftSec,
      endSec: segment.endFrame * frameShiftSec,
    }));
    return { words, phoneIds, phones: this.lexicon.idsToPhones(phoneIds), segments, score: alignment.score };
  }
  trainOnDataset(dataset, options = {}) {
    const epochs = options.epochs ?? 5;
    const augment = options.augment ? new AugmentPipeline({ seed: options.seed ?? 8 }) : null;
    const rng = new Rng(options.seed ?? 13);
    const history = [];
    const prepared = dataset.map((item) => ({
      features: item.features ?? this.extractFeatures(item.signal),
      label: item.label ?? item.phoneIds ?? this.lexicon.wordsToIds(item.words, false),
      signal: item.signal,
      words: item.words,
    }));
    for (let epoch = 0; epoch < epochs; epoch++) {
      let epochData = prepared;
      if (augment !== null) {
        epochData = prepared.map((item) => {
          if (item.signal) {
            const augmented = augment.augmentWaveform(item.signal, this.sampleRate);
            return { ...item, features: this.extractFeatures(augmented.signal) };
          }
          const augmented = augment.augmentFeatures(item.features);
          return { ...item, features: augmented.features };
        });
      }
      const result = this.acousticModel.trainEpoch(epochData, rng);
      history.push({ epoch, meanLoss: result.meanLoss, utterances: result.utterances });
      if (options.onEpoch) {
        options.onEpoch(history[history.length - 1]);
      }
    }
    return history;
  }
  evaluate(dataset) {
    const pairs = [];
    const phonePairs = [];
    let totalConfidence = 0;
    for (const item of dataset) {
      const result = this.transcribe(item.signal);
      const referenceText = item.text ?? item.words.join(' ');
      pairs.push({ reference: referenceText, hypothesis: result.text });
      const referencePhones = item.phones
        ? item.phones.filter((phone) => phone !== 'sil')
        : this.lexicon.wordsToPhones(item.words, false);
      phonePairs.push({ reference: referencePhones, hypothesis: result.phones });
      totalConfidence += result.confidence;
    }
    const wordMetrics = corpusErrorRate(pairs, 'word');
    const charPairs = pairs.map((pair) => ({
      reference: pair.reference,
      hypothesis: pair.hypothesis,
    }));
    let totalCerErrors = 0;
    let totalCerReference = 0;
    for (const pair of charPairs) {
      const cer = characterErrorRate(pair.reference, pair.hypothesis);
      totalCerErrors += cer.errors;
      totalCerReference += cer.referenceLength;
    }
    const phoneMetrics = corpusErrorRate(phonePairs, 'phone');
    return {
      wer: wordMetrics.rate,
      cer: totalCerReference === 0 ? 0 : totalCerErrors / totalCerReference,
      per: phoneMetrics.rate,
      sentenceAccuracy: wordMetrics.sentenceAccuracy,
      meanConfidence: dataset.length > 0 ? totalConfidence / dataset.length : 0,
      pairs,
    };
  }
}
export function trainSyntheticRecognizer(options = {}) {
  const lexicon = options.lexicon ?? defaultLexicon();
  const words = options.words ?? ['ala', 'kot', 'dom', 'las', 'woda', 'osaka', 'sata', 'andagi'];
  const trainData = generateSyntheticDataset({
    lexicon,
    words,
    count: options.trainCount ?? 32,
    wordsPerUtterance: options.wordsPerUtterance ?? 1,
    seed: options.seed ?? 4242,
  });
  const recognizer = new SpeechRecognizer({
    lexicon,
    hiddenSizes: options.hiddenSizes ?? [48, 48],
    learningRate: options.learningRate ?? 0.008,
    seed: options.seed ?? 2024,
  });
  const sentences = trainData.map((item) => item.words);
  const languageModel = new NGramLM(2);
  languageModel.train(sentences);
  recognizer.languageModel = languageModel;
  const initialLoss = recognizer.acousticModel.loss(
    recognizer.extractFeatures(trainData[0].signal),
    trainData[0].phoneIds.filter((id) => id !== recognizer.blank),
  );
  const history = recognizer.trainOnDataset(
    trainData.map((item) => ({
      ...item,
      label: item.phoneIds.filter((id) => id !== recognizer.blank),
    })),
    { epochs: options.epochs ?? 6, augment: options.augment ?? false, seed: options.seed ?? 5 },
  );
  return { recognizer, trainData, history, initialLoss, languageModel };
}
export function synthesizeAndTranscribe(text, recognizer, options = {}) {
  const synthesizer = new FormantSynthesizer({
    basePitch: options.basePitch ?? 130,
    seed: options.seed ?? 1,
  });
  const result = synthesizer.synthesizeText(text, { returnSegments: true });
  const transcription = recognizer.transcribe(result.signal, options);
  const wer = wordErrorRate(text, transcription.text);
  return { signal: result.signal, segments: result.segments, transcription, wer: wer.wer };
}
export function phoneErrorForUtterance(recognizer, item) {
  const result = recognizer.transcribe(item.signal);
  const reference = item.phones.filter((phone) => phone !== 'sil');
  return phoneErrorRate(reference, result.phones);
}
