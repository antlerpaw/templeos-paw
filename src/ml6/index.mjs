import { RNG } from "./rng.mjs";
import {
  buildFrameDataset, clipToMel, datasetToMel, makeSyntheticDataset,
  normalizePeak, splitDataset, wavEncode,
} from "./audio.mjs";
import { denormalizeFrames } from "./dsp.mjs";
import { VQVAE } from "./vqvae.mjs";
import { AudioTransformer, buildTokenDataset } from "./transformer.mjs";
import { DiffusionMel } from "./diffusion.mjs";
import { VocoderBank } from "./vocoder.mjs";
import { evaluateWaveformPair, fadLike } from "./metrics.mjs";
export * from "./rng.mjs";
export * from "./tensor.mjs";
export * from "./dsp.mjs";
export * from "./audio.mjs";
export * from "./vqvae.mjs";
export * from "./transformer.mjs";
export * from "./diffusion.mjs";
export * from "./vocoder.mjs";
export * from "./metrics.mjs";
export const ML6_VERSION = "run14-ml6-1.0.0";
export const DEFAULT_CONFIG = {
  sampleRate: 8000,
  duration: 0.64,
  fftSize: 256,
  hop: 64,
  nMels: 24,
  hiddenDim: 48,
  latentDim: 16,
  codebookSize: 64,
  dModel: 48,
  nHeads: 4,
  nLayers: 2,
  condDim: 32,
  diffusionSteps: 60,
  diffusionHiddenDim: 64,
  seed: 1406,
};
export function validateConfig(config) {
  const merged = { ...DEFAULT_CONFIG, ...config };
  const errors = [];
  if (merged.sampleRate < 4000) errors.push("sampleRate too low");
  if ((merged.fftSize & (merged.fftSize - 1)) !== 0) errors.push("fftSize must be power of two");
  if (merged.hop <= 0 || merged.hop > merged.fftSize) errors.push("hop out of range");
  if (merged.nMels < 4) errors.push("nMels too small");
  if (merged.codebookSize < 4) errors.push("codebookSize too small");
  if (merged.dModel % merged.nHeads !== 0) errors.push("dModel must divide by nHeads");
  if (merged.latentDim < 2) errors.push("latentDim too small");
  return { config: merged, errors, valid: errors.length === 0 };
}
export class AudioGen {
  constructor(config = {}) {
    const validation = validateConfig(config);
    if (!validation.valid) throw new RangeError(validation.errors.join("; "));
    this.config = validation.config;
    this.rng = new RNG(this.config.seed);
    this.vqvae = new VQVAE({
      inputDim: this.config.nMels,
      hiddenDim: this.config.hiddenDim,
      latentDim: this.config.latentDim,
      codebookSize: this.config.codebookSize,
      rng: this.rng.fork("vqvae"),
      lr: config.vqvaeLr ?? 0.006,
    });
    this.transformer = new AudioTransformer({
      vocabSize: this.config.codebookSize,
      dModel: this.config.dModel,
      nHeads: this.config.nHeads,
      nLayers: this.config.nLayers,
      condDim: this.config.condDim,
      rng: this.rng.fork("transformer"),
      lr: config.transformerLr ?? 0.006,
    });
    this.diffusion = new DiffusionMel({
      melDim: this.config.nMels,
      timesteps: this.config.diffusionSteps,
      hiddenDim: this.config.diffusionHiddenDim,
      condDim: this.config.condDim,
      rng: this.rng.fork("diffusion"),
      lr: config.diffusionLr ?? 0.004,
    });
    this.vocoder = new VocoderBank({
      sampleRate: this.config.sampleRate,
      fftSize: this.config.fftSize,
      hop: this.config.hop,
      nMels: this.config.nMels,
      melDim: this.config.nMels,
    });
    this.frameMean = new Array(this.config.nMels).fill(0);
    this.frameStd = new Array(this.config.nMels).fill(1);
    this.dataset = null;
    this.frameDataset = null;
    this.tokenDataset = null;
    this.trainingLog = [];
  }
  prepareDataset(options = {}) {
    const clips = options.clips ?? makeSyntheticDataset({
      count: options.count ?? 24,
      sampleRate: this.config.sampleRate,
      duration: this.config.duration,
      rng: this.rng.fork("dataset"),
    });
    const melItems = datasetToMel(clips, {
      fftSize: this.config.fftSize,
      hop: this.config.hop,
      nMels: this.config.nMels,
    });
    const frameDataset = buildFrameDataset(melItems);
    this.dataset = clips;
    this.melItems = melItems;
    this.frameDataset = frameDataset;
    this.frameMean = frameDataset.mean;
    this.frameStd = frameDataset.std;
    return { clips, melItems, frameDataset };
  }
  ensureDataset(options = {}) {
    if (!this.frameDataset) this.prepareDataset(options);
    return this.frameDataset;
  }
  trainVQVAE(options = {}) {
    const frameDataset = this.ensureDataset(options);
    const split = splitDataset(frameDataset.sequences, 0.85, this.rng.fork("split-vq"));
    const history = this.vqvae.train(split.train, { epochs: options.epochs ?? 12, resetDeadCodes: true });
    this.tokenDataset = buildTokenDataset(this.vqvae.tokenizeSequences(frameDataset.sequences));
    const usage = this.vqvae.codebookUsage(this.tokenDataset.map((item) => item.tokens));
    const record = { stage: "vqvae", history, usage };
    this.trainingLog.push(record);
    return record;
  }
  ensureTokens(options = {}) {
    if (!this.tokenDataset) this.trainVQVAE(options);
    return this.tokenDataset;
  }
  trainTransformer(options = {}) {
    const tokens = this.ensureTokens(options);
    const history = this.transformer.train(tokens, { epochs: options.epochs ?? 20 });
    const record = {
      stage: "transformer",
      history,
      perplexity: this.transformer.perplexity(tokens),
    };
    this.trainingLog.push(record);
    return record;
  }
  trainDiffusion(options = {}) {
    const frameDataset = this.ensureDataset(options);
    const history = this.diffusion.train(frameDataset.sequences, { epochs: options.epochs ?? 10 });
    const record = { stage: "diffusion", history };
    this.trainingLog.push(record);
    return record;
  }
  trainVocoder(options = {}) {
    this.ensureDataset(options);
    const pairs = this.dataset.map((clip, index) => ({
      logMel: this.melItems[index].logMel,
      waveform: clip.waveform,
    }));
    const history = this.vocoder.neural.train(pairs, { epochs: options.epochs ?? 4 });
    const record = { stage: "vocoder", history };
    this.trainingLog.push(record);
    return record;
  }
  trainAll(options = {}) {
    this.prepareDataset(options);
    const vqvae = this.trainVQVAE({ epochs: options.vqvaeEpochs ?? 10 });
    const transformer = this.trainTransformer({ epochs: options.transformerEpochs ?? 16 });
    const diffusion = this.trainDiffusion({ epochs: options.diffusionEpochs ?? 8 });
    const vocoder = options.trainVocoder ? this.trainVocoder({ epochs: options.vocoderEpochs ?? 3 }) : null;
    return { vqvae, transformer, diffusion, vocoder };
  }
  denormalize(frames) {
    return denormalizeFrames(frames, this.frameMean, this.frameStd);
  }
  generateTokens(prompt, options = {}) {
    const generate = options.useCache === false
      ? this.transformer.generate.bind(this.transformer)
      : this.transformer.generateWithCache.bind(this.transformer);
    return generate({
      prompt,
      promptTokens: options.promptTokens ?? [],
      maxNewTokens: options.maxNewTokens ?? 32,
      temperature: options.temperature ?? 0.9,
      topK: options.topK ?? 0,
      topP: options.topP ?? 0.95,
      greedy: options.greedy ?? false,
      rng: options.rng ?? this.rng.fork(`gen-${prompt}`),
    });
  }
  tokensToWaveform(tokens, options = {}) {
    const normalizedMel = this.vqvae.decodeTokens(tokens, options.frames ?? tokens.length * 2);
    const logMel = this.denormalize(normalizedMel);
    const waveform = this.vocoder.synthesize(logMel, options.vocoder ?? "griffin-lim", {
      iterations: options.griffinLimIterations ?? 18,
      length: options.length ?? logMel.length * this.config.hop,
    });
    return { normalizedMel, logMel, waveform };
  }
  generateFromPrompt(prompt, options = {}) {
    const tokens = this.generateTokens(prompt, options);
    const rendered = this.tokensToWaveform(tokens, options);
    const wav = wavEncode(rendered.waveform, this.config.sampleRate);
    return {
      prompt,
      tokens,
      logMel: rendered.logMel,
      normalizedMel: rendered.normalizedMel,
      waveform: rendered.waveform,
      wav,
      sampleRate: this.config.sampleRate,
    };
  }
  generateDiffusion(prompt, options = {}) {
    const normalizedMel = this.diffusion.sample({
      frames: options.frames ?? 40,
      steps: options.steps ?? 16,
      method: options.method ?? "ddim",
      guidanceScale: options.guidanceScale ?? 2.5,
      prompt,
      rng: options.rng ?? this.rng.fork(`diffusion-${prompt}`),
    });
    const logMel = this.denormalize(normalizedMel);
    const waveform = this.vocoder.synthesize(logMel, options.vocoder ?? "griffin-lim", {
      iterations: options.griffinLimIterations ?? 18,
      length: logMel.length * this.config.hop,
    });
    return {
      prompt,
      normalizedMel,
      logMel,
      waveform,
      wav: wavEncode(waveform, this.config.sampleRate),
      sampleRate: this.config.sampleRate,
    };
  }
  reconstructClip(clip, options = {}) {
    const mel = clipToMel(clip, {
      fftSize: this.config.fftSize,
      hop: this.config.hop,
      nMels: this.config.nMels,
    });
    const normalized = mel.logMel.map((frame) =>
      frame.map((value, dim) => (value - this.frameMean[dim]) / this.frameStd[dim]),
    );
    const encoded = this.vqvae.encode(normalized);
    const rendered = this.tokensToWaveform(encoded.indices, {
      ...options,
      frames: normalized.length,
      length: clip.waveform.length,
    });
    return {
      tokens: encoded.indices,
      logMel: rendered.logMel,
      waveform: rendered.waveform,
      metrics: evaluateWaveformPair(clip.waveform, rendered.waveform, {
        sampleRate: this.config.sampleRate,
        fftSize: this.config.fftSize,
        hop: this.config.hop,
        nMels: this.config.nMels,
      }),
    };
  }
  evaluate(options = {}) {
    this.ensureDataset(options);
    const reconstructions = this.dataset.slice(0, options.limit ?? 4).map((clip) => this.reconstructClip(clip));
    const generated = reconstructions.map((item) => item.waveform);
    const referenceMel = this.melItems.slice(0, generated.length).map((item) => item.logMel);
    const generatedMel = reconstructions.map((item) => item.logMel);
    return {
      reconstructions: reconstructions.map((item) => item.metrics),
      meanMelDistance: reconstructions.reduce((sum, item) => sum + item.metrics.melDistance, 0) / Math.max(1, reconstructions.length),
      fadLike: fadLike(referenceMel, generatedMel),
      codebook: this.vqvae.codebookUsage(reconstructions.map((item) => item.tokens)),
    };
  }
  checkpoint() {
    return {
      version: ML6_VERSION,
      config: this.config,
      frameMean: this.frameMean,
      frameStd: this.frameStd,
      vqvae: this.vqvae.serialize(),
      transformer: this.transformer.serialize(),
      diffusion: this.diffusion.serialize(),
      neuralVocoder: this.vocoder.neural.serialize(),
      trainingLog: this.trainingLog.map((record) => ({
        stage: record.stage,
        history: record.history,
        usage: record.usage ?? null,
        perplexity: record.perplexity ?? null,
      })),
      rngState: this.rng.getState(),
    };
  }
  checkpointJSON() {
    return JSON.stringify(this.checkpoint());
  }
  static fromCheckpoint(data) {
    const parsed = typeof data === "string" ? JSON.parse(data) : data;
    const model = new AudioGen(parsed.config);
    model.frameMean = parsed.frameMean;
    model.frameStd = parsed.frameStd;
    model.vqvae = VQVAE.deserialize(parsed.vqvae);
    model.transformer = AudioTransformer.deserialize(parsed.transformer);
    model.diffusion = DiffusionMel.deserialize(parsed.diffusion);
    if (parsed.neuralVocoder) {
      const { NeuralVocoderLite } = { NeuralVocoderLite: model.vocoder.neural.constructor };
      model.vocoder.neural = NeuralVocoderLite.deserialize(parsed.neuralVocoder);
    }
    model.trainingLog = parsed.trainingLog ?? [];
    if (parsed.rngState) model.rng.setState(parsed.rngState);
    return model;
  }
  summary() {
    return {
      version: ML6_VERSION,
      config: this.config,
      vqvaeSteps: this.vqvae.trainingSteps,
      transformerSteps: this.transformer.trainingSteps,
      diffusionSteps: this.diffusion.trainingSteps,
      codebook: this.vqvae.codebookUsage(),
      datasetClips: this.dataset?.length ?? 0,
    };
  }
}
export function createAudioGen(config = {}) {
  return new AudioGen(config);
}
export function quickDemo(options = {}) {
  const model = new AudioGen({ seed: options.seed ?? 7, codebookSize: 32, dModel: 32, hiddenDim: 32 });
  model.prepareDataset({ count: options.count ?? 12 });
  model.trainVQVAE({ epochs: options.vqvaeEpochs ?? 4 });
  model.trainTransformer({ epochs: options.transformerEpochs ?? 6 });
  const generated = model.generateFromPrompt(options.prompt ?? "sata andagi jingle cute", {
    maxNewTokens: 20,
    griffinLimIterations: 8,
  });
  return { model, generated, summary: model.summary() };
}
export function normalizeGeneratedWaveform(waveform) {
  return normalizePeak(waveform, 0.92);
}
