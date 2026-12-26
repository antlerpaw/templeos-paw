export * from "./rng.mjs";
export * from "./tensor.mjs";
export * from "./image.mjs";
export * from "./layers.mjs";
export * from "./attention.mjs";
export * from "./vit.mjs";
export * from "./cnn.mjs";
export * from "./data.mjs";
export * from "./augment.mjs";
export * from "./metrics.mjs";
export * from "./train.mjs";
export * from "./quantize.mjs";
export * from "./viz.mjs";

import { VisionTransformer } from "./vit.mjs";
import { SimpleCNN } from "./cnn.mjs";
import { makeShapesDataset, makeDigitsDataset, stratifiedSplit } from "./data.mjs";
import { Trainer } from "./train.mjs";
import { evaluateModel } from "./metrics.mjs";
import { RNG } from "./rng.mjs";

export function demoShapesViT(opts = {}) {
  const rng = new RNG(opts.seed ?? 42);
  const data = makeShapesDataset(opts.nPerClass ?? 40, { size: 12, numClasses: 4, rng });
  const { train, val } = stratifiedSplit(data, 0.25, rng);
  const model = new VisionTransformer({
    imageSize: 12,
    patchSize: 4,
    inChannels: 1,
    numClasses: 4,
    dim: 32,
    depth: 2,
    numHeads: 4,
    seed: opts.seed ?? 42,
  });
  const trainer = new Trainer(model, { lr: 3e-3, weightDecay: 0.01, labelSmoothing: 0.05, rng });
  trainer.fit(train, { epochs: opts.epochs ?? 12, batchSize: 16, valData: val });
  const evaluation = evaluateModel(model, val, { numClasses: 4 });
  return { model, trainer, train, val, evaluation, history: trainer.history.records };
}

export function demoDigitsViT(opts = {}) {
  const rng = new RNG(opts.seed ?? 7);
  const size = opts.size ?? 14;
  const patchSize = opts.patchSize ?? 7;
  const data = makeDigitsDataset(opts.nPerClass ?? 15, { size, rng });
  const { train, val } = stratifiedSplit(data, 0.25, rng);
  const model = new VisionTransformer({
    imageSize: size,
    patchSize,
    inChannels: 1,
    numClasses: 10,
    dim: 32,
    depth: 2,
    numHeads: 4,
    seed: opts.seed ?? 7,
  });
  const trainer = new Trainer(model, { lr: 3e-3, weightDecay: 0.01, rng });
  trainer.fit(train, { epochs: opts.epochs ?? 10, batchSize: 16, valData: val });
  const evaluation = evaluateModel(model, val, { numClasses: 10 });
  return { model, trainer, train, val, evaluation, history: trainer.history.records };
}

export function demoShapesCNN(opts = {}) {
  const rng = new RNG(opts.seed ?? 42);
  const data = makeShapesDataset(opts.nPerClass ?? 40, { size: 12, numClasses: 4, rng });
  const { train, val } = stratifiedSplit(data, 0.25, rng);
  const model = new SimpleCNN({ imageSize: 12, inChannels: 1, numClasses: 4, channels: [8, 16], seed: opts.seed ?? 42 });
  const trainer = new Trainer(model, { lr: 3e-3, weightDecay: 0.001, rng });
  trainer.fit(train, { epochs: opts.epochs ?? 10, batchSize: 16, valData: val, cnn: true });
  const evaluation = evaluateModel(model, val, { numClasses: 4 });
  return { model, trainer, train, val, evaluation, history: trainer.history.records };
}

export function benchmarkInference(model, images, repeats = 3) {
  const start = performance.now();
  let predictions = [];
  for (let r = 0; r < repeats; r++) {
    predictions = images.map((img) => model.predict(img));
  }
  const elapsedMs = performance.now() - start;
  const total = images.length * repeats;
  return {
    predictions,
    totalImages: total,
    elapsedMs,
    msPerImage: elapsedMs / total,
    imagesPerSecond: total / (elapsedMs / 1000),
  };
}

export function compareModels(models, data) {
  return models.map(({ name, model }) => {
    const evaluation = evaluateModel(model, data, { numClasses: model.numClasses });
    const bench = benchmarkInference(model, data.slice(0, Math.min(20, data.length)), 1);
    return {
      name,
      accuracy: evaluation.accuracy,
      macroF1: evaluation.macroF1,
      logLoss: evaluation.logLoss,
      params: model.paramCount(),
      msPerImage: bench.msPerImage,
    };
  });
}
