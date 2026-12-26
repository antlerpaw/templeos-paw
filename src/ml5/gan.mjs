import { Tensor } from './tensor.mjs';
import { Rng } from './rng.mjs';
import { createOptimizer, clipGradNorm, EMA, gradNorm } from './optim.mjs';
import {
  ganDiscriminatorBce, ganGeneratorBce, wganCriticLoss, wganGeneratorLoss,
  gradientPenalty, hingeDiscriminator, hingeGenerator, lsganDiscriminator,
  lsganGenerator, discriminatorAccuracy, featureMatchingLoss, diversityLoss,
  r1Penalty,
} from './losses.mjs';
import { sampleLatent, sampleLabels, instanceNoiseTensor, Dataset } from './data.mjs';
import { evaluateSamples } from './metrics.mjs';
import { serializeGan, loadGan } from './serialize.mjs';
import { mean } from './utils.mjs';
export function interpolateLatent(start, end, steps, method = 'linear') {
  if (start.shape.join('x') !== end.shape.join('x')) throw new RangeError('latent shape mismatch');
  if (steps < 2) throw new RangeError('interpolation needs at least 2 steps');
  const out = [];
  for (let step = 0; step < steps; step++) {
    const t = step / (steps - 1);
    const data = new Float64Array(start.size);
    if (method === 'linear') {
      for (let i = 0; i < start.size; i++) {
        data[i] = (1 - t) * start.data[i] + t * end.data[i];
      }
    } else if (method === 'slerp') {
      for (let row = 0; row < start.rows; row++) {
        const offset = row * start.cols;
        let dot = 0;
        let normA = 0;
        let normB = 0;
        for (let c = 0; c < start.cols; c++) {
          dot += start.data[offset + c] * end.data[offset + c];
          normA += start.data[offset + c] ** 2;
          normB += end.data[offset + c] ** 2;
        }
        normA = Math.sqrt(normA);
        normB = Math.sqrt(normB);
        const cosine = Math.max(-1, Math.min(1, dot / Math.max(1e-12, normA * normB)));
        const theta = Math.acos(cosine);
        if (theta < 1e-6) {
          for (let c = 0; c < start.cols; c++) {
            data[offset + c] = (1 - t) * start.data[offset + c] + t * end.data[offset + c];
          }
        } else {
          const sinTheta = Math.sin(theta);
          const weightA = Math.sin((1 - t) * theta) / sinTheta;
          const weightB = Math.sin(t * theta) / sinTheta;
          for (let c = 0; c < start.cols; c++) {
            data[offset + c] = weightA * start.data[offset + c] + weightB * end.data[offset + c];
          }
        }
      }
    } else {
      throw new RangeError(`unknown interpolation ${method}`);
    }
    const tensor = new Tensor(data, [...start.shape]);
    tensor.requiresGrad = false;
    out.push(tensor);
  }
  return out;
}
export function truncateLatent(latent, psi = 0.7, center = null) {
  const data = new Float64Array(latent.size);
  for (let i = 0; i < latent.size; i++) {
    const meanValue = center ? center.data[i % center.size] : 0;
    data[i] = meanValue + psi * (latent.data[i] - meanValue);
  }
  const out = new Tensor(data, [...latent.shape]);
  out.requiresGrad = false;
  return out;
}
export class GanTrainer {
  constructor(generator, discriminator, options = {}) {
    this.generator = generator;
    this.discriminator = discriminator;
    this.rng = options.rng || new Rng(options.seed ?? 131);
    this.latentDim = options.latentDim ?? generator.latentDim;
    this.classes = options.classes ?? generator.classes ?? 0;
    this.lossKind = options.loss || 'bce';
    this.nCritic = options.nCritic ?? (this.lossKind === 'wgan-gp' ? 5 : 1);
    this.gpLambda = options.gpLambda ?? 10;
    this.labelSmoothing = options.labelSmoothing ?? 0;
    this.instanceNoise = options.instanceNoise ?? 0;
    this.instanceNoiseDecay = options.instanceNoiseDecay ?? 1;
    this.featureMatchingWeight = options.featureMatchingWeight ?? 0;
    this.diversityWeight = options.diversityWeight ?? 0;
    this.r1Gamma = options.r1Gamma ?? 0;
    this.clipNorm = options.clipNorm ?? 0;
    this.latentDistribution = options.latentDistribution || 'normal';
    const optimizerKind = options.optimizer || 'adam';
    this.generatorOptimizer = createOptimizer(optimizerKind, generator.parameters(), {
      lr: options.generatorLr ?? options.lr ?? 0.0002,
      beta1: options.beta1 ?? 0.5,
      beta2: options.beta2 ?? 0.999,
      weightDecay: options.weightDecay ?? 0,
    });
    this.discriminatorOptimizer = createOptimizer(optimizerKind, discriminator.parameters(), {
      lr: options.discriminatorLr ?? options.lr ?? 0.0002,
      beta1: options.beta1 ?? 0.5,
      beta2: options.beta2 ?? 0.999,
      weightDecay: options.weightDecay ?? 0,
    });
    this.ema = options.emaDecay ? new EMA(generator.parameters(), options.emaDecay) : null;
    this.stepCount = 0;
    this.history = [];
  }
  generatorForward(latent, labels) {
    return this.classes
      ? this.generator.forward(latent, labels)
      : this.generator.forward(latent);
  }
  discriminatorForward(input, labels) {
    return this.classes
      ? this.discriminator.forward(input, labels)
      : this.discriminator.forward(input);
  }
  makeLatent(batchSize) {
    return sampleLatent(batchSize, this.latentDim, this.rng, this.latentDistribution);
  }
  makeLabels(batchSize) {
    return this.classes ? sampleLabels(batchSize, this.classes, this.rng) : null;
  }
  discriminatorLoss(real, realLabels, fakeDetached, fakeLabels) {
    const realInput = instanceNoiseTensor(real, this.instanceNoise, this.rng);
    const fakeInput = instanceNoiseTensor(fakeDetached, this.instanceNoise, this.rng);
    const realScores = this.discriminatorForward(realInput, realLabels);
    const fakeScores = this.discriminatorForward(fakeInput, fakeLabels);
    let loss;
    let penaltyValue = 0;
    if (this.lossKind === 'bce') {
      loss = ganDiscriminatorBce(realScores, fakeScores, {
        labelSmoothing: this.labelSmoothing,
      });
    } else if (this.lossKind === 'wgan' || this.lossKind === 'wgan-gp') {
      loss = wganCriticLoss(realScores, fakeScores);
      if (this.lossKind === 'wgan-gp') {
        const labelsForPenalty = fakeLabels;
        const penalty = gradientPenalty(
          (input) => this.discriminatorForward(input, labelsForPenalty),
          real,
          fakeDetached,
          { rng: this.rng, lambda: this.gpLambda },
        );
        penaltyValue = penalty.item() / this.gpLambda;
        loss = loss.add(penalty);
      }
    } else if (this.lossKind === 'hinge') {
      loss = hingeDiscriminator(realScores, fakeScores);
    } else if (this.lossKind === 'lsgan') {
      loss = lsganDiscriminator(realScores, fakeScores);
    } else {
      throw new RangeError(`unknown GAN loss ${this.lossKind}`);
    }
    if (this.r1Gamma > 0) {
      const labelsForR1 = realLabels;
      const penalty = r1Penalty(
        (input) => this.discriminatorForward(input, labelsForR1),
        real,
        { gamma: this.r1Gamma },
      );
      loss = loss.add(penalty);
    }
    return {
      loss,
      realScores,
      fakeScores,
      penalty: penaltyValue,
      accuracy: discriminatorAccuracy(realScores, fakeScores),
    };
  }
  generatorLoss(fake, latent, fakeLabels, real = null, realLabels = null) {
    const fakeScores = this.discriminatorForward(fake, fakeLabels);
    let loss;
    if (this.lossKind === 'bce') loss = ganGeneratorBce(fakeScores);
    else if (this.lossKind === 'wgan' || this.lossKind === 'wgan-gp') {
      loss = wganGeneratorLoss(fakeScores);
    } else if (this.lossKind === 'hinge') loss = hingeGenerator(fakeScores);
    else if (this.lossKind === 'lsgan') loss = lsganGenerator(fakeScores);
    else throw new RangeError(`unknown GAN loss ${this.lossKind}`);
    if (this.featureMatchingWeight > 0 && real && this.discriminator.features) {
      const realFeatures = this.classes
        ? this.discriminator.features(real, realLabels)
        : this.discriminator.features(real);
      const fakeFeatures = this.classes
        ? this.discriminator.features(fake, fakeLabels)
        : this.discriminator.features(fake);
      loss = loss.add(
        featureMatchingLoss(realFeatures, fakeFeatures).scale(this.featureMatchingWeight),
      );
    }
    if (this.diversityWeight > 0) {
      loss = loss.add(diversityLoss(fake, latent).scale(this.diversityWeight));
    }
    return { loss, fakeScores };
  }
  trainDiscriminatorStep(real, realLabels = null) {
    const batchSize = real.rows;
    const latent = this.makeLatent(batchSize);
    const fakeLabels = this.classes ? [...realLabels] : null;
    const fake = this.generatorForward(latent, fakeLabels).detach();
    this.discriminator.zeroGrad();
    const result = this.discriminatorLoss(real, realLabels, fake, fakeLabels);
    result.loss.backward();
    const norm = gradNorm(this.discriminator.parameters());
    if (this.clipNorm > 0) clipGradNorm(this.discriminator.parameters(), this.clipNorm);
    this.discriminatorOptimizer.step();
    return {
      discriminatorLoss: result.loss.item(),
      discriminatorAccuracy: result.accuracy,
      realScoreMean: result.realScores.meanValue(),
      fakeScoreMean: result.fakeScores.meanValue(),
      gradientPenalty: result.penalty,
      discriminatorGradNorm: norm,
    };
  }
  trainGeneratorStep(batchSize, real = null, realLabels = null) {
    const latent = this.makeLatent(batchSize);
    const fakeLabels = this.makeLabels(batchSize);
    this.generator.zeroGrad();
    const fake = this.generatorForward(latent, fakeLabels);
    const result = this.generatorLoss(fake, latent, fakeLabels, real, realLabels);
    result.loss.backward();
    const norm = gradNorm(this.generator.parameters());
    if (this.clipNorm > 0) clipGradNorm(this.generator.parameters(), this.clipNorm);
    this.generatorOptimizer.step();
    if (this.ema) this.ema.update();
    return {
      generatorLoss: result.loss.item(),
      fakeScoreMean: result.fakeScores.meanValue(),
      generatorGradNorm: norm,
    };
  }
  trainStep(real, realLabels = null) {
    let discriminatorStats = null;
    for (let i = 0; i < this.nCritic; i++) {
      discriminatorStats = this.trainDiscriminatorStep(real, realLabels);
    }
    const generatorStats = this.trainGeneratorStep(real.rows, real, realLabels);
    this.stepCount += 1;
    this.instanceNoise *= this.instanceNoiseDecay;
    const stats = { step: this.stepCount, ...discriminatorStats, ...generatorStats };
    this.history.push(stats);
    return stats;
  }
  train(dataset, options = {}) {
    const data = dataset instanceof Dataset
      ? dataset
      : new Dataset(dataset.data || dataset, dataset.labels || null);
    const epochs = options.epochs ?? 10;
    const batchSize = options.batchSize ?? 32;
    const epochHistory = [];
    for (let epoch = 0; epoch < epochs; epoch++) {
      const batches = data.batches(batchSize, this.rng);
      const epochStats = [];
      for (const batch of batches) {
        epochStats.push(this.trainStep(batch.tensor, batch.labels));
      }
      const summary = {
        epoch,
        discriminatorLoss: mean(epochStats.map((entry) => entry.discriminatorLoss)),
        generatorLoss: mean(epochStats.map((entry) => entry.generatorLoss)),
        discriminatorAccuracy: mean(epochStats.map((entry) => entry.discriminatorAccuracy)),
        realScoreMean: mean(epochStats.map((entry) => entry.realScoreMean)),
        fakeScoreMean: mean(epochStats.map((entry) => entry.fakeScoreMean)),
        steps: epochStats.length,
      };
      epochHistory.push(summary);
      if (options.onEpoch) options.onEpoch(summary, this);
    }
    return epochHistory;
  }
  trainSteps(dataset, steps, batchSize = 32) {
    const data = dataset instanceof Dataset
      ? dataset
      : new Dataset(dataset.data || dataset, dataset.labels || null);
    const out = [];
    for (let step = 0; step < steps; step++) {
      const batch = data.randomBatch(batchSize, this.rng);
      out.push(this.trainStep(batch.tensor, batch.labels));
    }
    return out;
  }
  sample(count, options = {}) {
    const latent = options.latent || this.makeLatent(count);
    const labels = options.labels || this.makeLabels(count);
    const useEma = options.ema && this.ema;
    if (useEma) this.ema.applyTo();
    try {
      const samples = this.generatorForward(latent, labels);
      return { samples, rows: samples.toArray(), labels, latent };
    } finally {
      if (useEma) this.ema.restore();
    }
  }
  interpolate(count = 8, method = 'linear', labels = null) {
    const start = this.makeLatent(1);
    const end = this.makeLatent(1);
    const latents = interpolateLatent(start, end, count, method);
    const chosenLabels = labels || (this.classes ? new Array(count).fill(0) : null);
    const rows = latents.map((latent, index) => {
      const label = chosenLabels ? [chosenLabels[index]] : null;
      return this.generatorForward(latent, label).toArray()[0];
    });
    return { latents, rows };
  }
  evaluate(realRows, options = {}) {
    const count = options.count ?? Math.min(512, realRows.length);
    const generated = this.sample(count, { ema: options.ema });
    return evaluateSamples(realRows, generated.rows, {
      centers: options.centers,
      radius: options.radius,
      rng: this.rng.fork('evaluate'),
      precisionRecall: options.precisionRecall,
    });
  }
  checkpoint(meta = {}) {
    return serializeGan(this.generator, this.discriminator, {
      ...meta,
      stepCount: this.stepCount,
      lossKind: this.lossKind,
      latentDim: this.latentDim,
      classes: this.classes,
    });
  }
  loadCheckpoint(text) {
    const meta = loadGan(this.generator, this.discriminator, text);
    if (meta.stepCount) this.stepCount = meta.stepCount;
    return meta;
  }
  setLearningRates(generatorLr, discriminatorLr) {
    if (generatorLr !== undefined) this.generatorOptimizer.setLearningRate(generatorLr);
    if (discriminatorLr !== undefined) this.discriminatorOptimizer.setLearningRate(discriminatorLr);
  }
}
export function trainGanQuick(generator, discriminator, dataset, options = {}) {
  const trainer = new GanTrainer(generator, discriminator, options);
  const history = trainer.train(dataset, options);
  return { trainer, history };
}
export function summarizeHistory(history, window = 10) {
  if (!history.length) return null;
  const first = history.slice(0, window);
  const last = history.slice(-window);
  const avg = (entries, key) => mean(entries.map((entry) => entry[key]));
  return {
    steps: history.length,
    firstDiscriminatorLoss: avg(first, 'discriminatorLoss'),
    lastDiscriminatorLoss: avg(last, 'discriminatorLoss'),
    firstGeneratorLoss: avg(first, 'generatorLoss'),
    lastGeneratorLoss: avg(last, 'generatorLoss'),
    lastAccuracy: avg(last, 'discriminatorAccuracy'),
  };
}
