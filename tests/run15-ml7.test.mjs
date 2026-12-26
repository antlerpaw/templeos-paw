import test from "node:test";
import assert from "node:assert/strict";
import * as m from "../src/ml7/index.mjs";

let trainedCache = null;
function getTrainedShapes() {
  if (trainedCache) return trainedCache;
  const rng = new m.RNG(42);
  const data = m.makeShapesDataset(30, { size: 12, numClasses: 4, rng });
  const { train, val } = m.stratifiedSplit(data, 0.25, rng);
  const model = new m.VisionTransformer({
    imageSize: 12, patchSize: 6, numClasses: 4, dim: 24, depth: 2,
    numHeads: 4, mlpDim: 48, seed: 42,
  });
  const trainer = new m.Trainer(model, { lr: 0.005, weightDecay: 0.01, labelSmoothing: 0.05, rng });
  trainer.fit(train, { epochs: 15, batchSize: 16, valData: val });
  trainedCache = { model, trainer, train, val };
  return trainedCache;
}
function smallViT() {
  return new m.VisionTransformer({
    imageSize: 8, patchSize: 4, numClasses: 4, dim: 16, depth: 2,
    numHeads: 2, mlpDim: 32, seed: 3, dropout: 0.1,
  });
}

test("rng is deterministic and distributions are sane", () => {
  const a = new m.RNG(42);
  const b = new m.RNG(42);
  assert.deepEqual([a.random(), a.random(), a.randint(0, 100)], [b.random(), b.random(), b.randint(0, 100)]);
  const rng = new m.RNG(1);
  let sum = 0;
  for (let i = 0; i < 2000; i++) sum += rng.gauss();
  assert.ok(Math.abs(sum / 2000) < 0.1);
  const beta = rng.beta(0.2, 0.2);
  assert.ok(beta >= 0 && beta <= 1);
  assert.deepEqual([...rng.permutation(10)].sort((x, y) => x - y), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
});

test("tensor matmul backward passes numeric gradcheck", () => {
  const x = m.Tensor.fromArray2D([[1, 2], [3, 4]], { requiresGrad: true });
  const w = m.Tensor.fromArray2D([[0.5, -1], [2, 0.25]], { requiresGrad: true });
  const check = m.gradCheck(() => x.matmul(w).gelu().sumAll(), w, [0, 1, 2, 3]);
  assert.ok(check.ok, `maxDiff ${check.maxDiff}`);
  assert.deepEqual(x.matmul(w).shape, [2, 2]);
});

test("tensor broadcast add, slice and concat gradients flow", () => {
  const x = m.Tensor.fromArray2D([[1, 2, 3], [4, 5, 6]], { requiresGrad: true });
  const bias = m.Tensor.fromArray2D([[0.1, 0.2, 0.3]], { requiresGrad: true });
  const y = m.concatCols([x.add(bias).sliceCols(0, 2), x.sliceCols(2, 3)]);
  y.square().sumAll().backward();
  assert.ok(x.grad.every((g) => g !== 0));
  assert.ok(bias.grad[0] !== 0 && bias.grad[2] === 0);
  const rows = m.concatRows([x.sliceRows(0, 1), x.sliceRows(1, 2)]);
  assert.deepEqual(rows.toArray2D(), x.toArray2D());
});

test("softmax rows sum to one and cross-entropy gradient is p minus target", () => {
  const logits = m.Tensor.fromArray2D([[2, 1, 0]], { requiresGrad: true });
  const probs = logits.softmaxRows();
  assert.ok(Math.abs(probs.data[0] + probs.data[1] + probs.data[2] - 1) < 1e-12);
  const loss = m.crossEntropy(logits, [1, 0, 0]);
  loss.backward();
  assert.ok(Math.abs(logits.grad[0] - (probs.data[0] - 1)) < 1e-12);
  assert.ok(loss.data[0] > 0 && loss.data[0] < 0.5);
});

test("layer norm normalizes rows and gradchecks", () => {
  const ln = new m.LayerNorm(4);
  const x = m.Tensor.fromArray2D([[1, 2, 3, 4], [10, -5, 0, 3]], { requiresGrad: true });
  const y = ln.forward(x);
  for (const row of y.toArray2D()) {
    const mean = row.reduce((a, b) => a + b, 0) / 4;
    assert.ok(Math.abs(mean) < 1e-9);
  }
  const check = m.gradCheck(() => ln.forward(x).square().sumAll(), x, [0, 5, 7]);
  assert.ok(check.ok, `maxDiff ${check.maxDiff}`);
  const rms = new m.RMSNorm(4).forward(x);
  assert.equal(rms.rows, 2);
});

test("linear and MLP shapes and parameter counts", () => {
  const rng = new m.RNG(5);
  const mlp = new m.MLP(16, 32, { rng, dropout: 0.1 });
  const x = m.Tensor.randn(5, 16, rng, 1);
  assert.deepEqual(mlp.forward(x, true).shape, [5, 16]);
  assert.deepEqual(mlp.forward(x, false).shape, [5, 16]);
  assert.equal(mlp.paramCount(), 16 * 32 + 32 + 32 * 16 + 16);
  const emb = new m.Embedding(10, 8, { rng });
  assert.deepEqual(emb.forward([1, 3, 3]).shape, [3, 8]);
});

test("multi-head self-attention shape and attention rows sum to one", () => {
  const rng = new m.RNG(6);
  const attn = new m.MultiHeadSelfAttention(16, 4, { rng });
  const x = m.Tensor.randn(5, 16, rng, 0.5);
  const y = attn.forward(x, false);
  assert.deepEqual(y.shape, [5, 16]);
  assert.equal(attn.lastAttention.length, 4);
  for (const head of attn.lastAttention) {
    for (let i = 0; i < 5; i++) {
      let s = 0;
      for (let j = 0; j < 5; j++) s += head.data[i * 5 + j];
      assert.ok(Math.abs(s - 1) < 1e-9);
    }
  }
  assert.throws(() => new m.MultiHeadSelfAttention(15, 4), /divisible/);
});

test("causal mask zeroes future attention", () => {
  const rng = new m.RNG(6);
  const q = m.Tensor.randn(4, 8, rng, 0.5);
  const { weights } = m.scaledDotProductAttention(q, q, q, { mask: m.causalMask(4) });
  assert.ok(weights[0 * 4 + 3] < 1e-6);
  assert.ok(weights[3 * 4 + 0] > 0);
  const cross = new m.CrossAttention(16, 2, { rng });
  assert.deepEqual(cross.forward(m.Tensor.randn(2, 16, rng), m.Tensor.randn(6, 16, rng), false).shape, [2, 16]);
});

test("patch embedding splits image into tokens", () => {
  const pe = new m.PatchEmbedding(12, 4, 3, 24, { seed: 1 });
  assert.equal(pe.numPatches, 9);
  assert.equal(pe.patchDim, 48);
  const img = m.makeImage(12, 12, 3, 0.5);
  assert.deepEqual(pe.forward(img).shape, [9, 24]);
  assert.throws(() => pe.forward(m.makeImage(8, 8, 3)), /expected/);
  assert.throws(() => new m.PatchEmbedding(10, 4, 1, 8), /divisible/);
});

test("positional embeddings: sinusoidal and interpolation", () => {
  const sin = m.sinusoidalPositionalEncoding(10, 16);
  assert.deepEqual(sin.shape, [10, 16]);
  assert.equal(sin.data[0], 0);
  assert.equal(sin.data[1], 1);
  const pos = new Float64Array(5 * 4).map((_, i) => i / 10);
  const bigger = m.interpolatePositionalEmbedding(pos, 2, 2, 4, 4, 4, true);
  assert.equal(bigger.length, 17 * 4);
  assert.deepEqual(Array.from(bigger.subarray(0, 4)), Array.from(pos.subarray(0, 4)));
});

test("ViT forward, predict and proba are consistent", () => {
  const model = smallViT();
  const img = m.renderShape(0, { size: 8, rng: new m.RNG(2) });
  const logits = model.forward(img, false);
  assert.deepEqual(logits.shape, [1, 4]);
  const probs = model.predictProba(img);
  assert.ok(Math.abs(probs.reduce((a, b) => a + b, 0) - 1) < 1e-9);
  assert.equal(model.predict(img), m.argmax(probs));
  assert.equal(model.getAttentionMaps(img).length, 2);
  assert.ok(model.paramCount() > 1000);
  assert.match(model.summary(), /ViT/);
});

test("ViT mean-pool and distilled variants forward", () => {
  const img = m.renderShape(1, { size: 8, rng: new m.RNG(2) });
  const meanPool = new m.VisionTransformer({
    imageSize: 8, patchSize: 4, numClasses: 4, dim: 16, depth: 1, numHeads: 2, pool: "mean", seed: 1,
  });
  assert.deepEqual(meanPool.forward(img, false).shape, [1, 4]);
  const distilled = new m.DistilledViT({
    imageSize: 8, patchSize: 4, numClasses: 4, dim: 16, depth: 1, numHeads: 2, seed: 1,
  });
  assert.deepEqual(distilled.forward(img, false).shape, [1, 4]);
  assert.ok(distilled.paramCount() > meanPool.paramCount());
});

test("image ops: flip, rotate, resize, patchify roundtrip, ppm", () => {
  const img = m.makeImage(4, 4, 1);
  m.setPixel(img, 0, 0, 0, 1);
  assert.equal(m.getPixel(m.flipHorizontal(img), 0, 3, 0), 1);
  assert.equal(m.getPixel(m.rotate90(img), 0, 3, 0), 1);
  assert.equal(m.resizeBilinear(img, 8, 8).h, 8);
  assert.equal(m.resizeNearest(img, 2, 2).w, 2);
  const { patches, gridH, gridW } = m.extractPatches(img, 2);
  const restored = m.unpatchify(patches, gridH, gridW, 2, 1);
  assert.deepEqual(Array.from(restored.data), Array.from(img.data));
  const ppm = m.imageToPPM(m.repeatChannels(img, 3));
  assert.equal(m.parsePPM(ppm).w, 4);
  assert.ok(m.sobelEdges(img).data.some((v) => v > 0));
  assert.match(m.imageToAscii(img), /@/);
});

test("augmentations preserve shape and label", () => {
  const rng = new m.RNG(10);
  const img = m.renderShape(2, { size: 12, channels: 3, rng });
  const variants = [
    m.randomHorizontalFlip(img, rng, 1),
    m.randomCrop(img, rng, 2),
    m.randomResizedCrop(img, rng),
    m.randomRotate(img, rng, 20),
    m.randomTranslate(img, rng, 2),
    m.colorJitter(img, rng, { brightness: 0.3, contrast: 0.3, saturation: 0.3 }),
    m.gaussianNoise(img, rng, 0.05),
    m.randomErasing(img, rng, { p: 1 }),
    m.cutout(img, rng, 4),
    m.solarize(img),
    m.posterize(img, 3),
  ];
  for (const v of variants) {
    assert.equal(v.h, 12);
    assert.equal(v.w, 12);
    assert.equal(v.label, 2);
    assert.ok(v.data.every((x) => Number.isFinite(x)));
  }
  const pipe = new m.AugmentPipeline({ rng, hflipP: 0.5, cropPadding: 2, maxRotate: 10, colorJitter: 0.2, erasingP: 0.3, randAugmentN: 2 });
  assert.equal(pipe.apply(img).label, 2);
});

test("mixup and cutmix produce valid soft targets", () => {
  const rng = new m.RNG(11);
  const a = m.renderShape(0, { size: 12, rng });
  const b = m.renderShape(1, { size: 12, rng });
  const mixed = m.mixupPair(a, b, 0.2, rng, 4);
  assert.ok(Math.abs(mixed.target.reduce((x, y) => x + y, 0) - 1) < 1e-9);
  assert.ok(mixed.lambda >= 0 && mixed.lambda <= 1);
  const cut = m.cutmixPair(a, b, 1.0, rng, 4);
  assert.ok(Math.abs(cut.target.reduce((x, y) => x + y, 0) - 1) < 1e-9);
  assert.equal(cut.image.h, 12);
  assert.equal(m.mixupBatch([a, b], 0.2, rng, 4).length, 2);
  assert.equal(m.cutmixBatch([a, b], 1.0, rng, 4).length, 2);
});

test("synthetic shapes and digits datasets are balanced", () => {
  const rng = new m.RNG(12);
  const shapes = m.makeShapesDataset(10, { size: 12, numClasses: 6, rng });
  assert.equal(shapes.length, 60);
  assert.deepEqual(m.classCounts(shapes, 6), [10, 10, 10, 10, 10, 10]);
  const digits = m.makeDigitsDataset(5, { size: 14, rng });
  assert.equal(digits.length, 50);
  assert.deepEqual(m.classCounts(digits, 10), new Array(10).fill(5));
  const stats = m.datasetStats(shapes);
  assert.equal(stats.count, 60);
  assert.ok(stats.mean[0] > 0 && stats.mean[0] < 1);
});

test("textures, xor, stratified split and Dataset wrapper", () => {
  const rng = new m.RNG(13);
  const textures = m.makeTexturesDataset(8, { size: 12, rng });
  assert.equal(textures.length, 32);
  const xor = m.makeXORDataset(40, { size: 8, rng });
  assert.ok(xor.every((d) => d.label === 0 || d.label === 1));
  const { train, val } = m.stratifiedSplit(textures, 0.25, rng);
  assert.equal(train.length + val.length, 32);
  assert.deepEqual(m.classCounts(val, 4), [2, 2, 2, 2]);
  const ds = new m.Dataset(textures, { numClasses: 4 });
  assert.equal(ds.length, 32);
  assert.equal(ds.batches(16, rng).length, 2);
});

test("conv2d forward shape and numeric gradient", () => {
  const rng = new m.RNG(14);
  const conv = new m.Conv2d(1, 2, 3, { rng, name: "c" });
  const img = m.renderShape(0, { size: 6, rng });
  const out = conv.forward(img);
  assert.equal(out.h, 6);
  assert.equal(out.c, 2);
  const gradOut = { data: new Float64Array(out.data.length).fill(0.01), h: out.h, w: out.w, c: out.c, label: -1 };
  conv.weight.grad.fill(0);
  conv.backward(gradOut);
  const analytic = conv.weight.grad[0];
  const eps = 1e-5;
  const lossOf = () => conv.forward(img).data.reduce((s, v) => s + v * 0.01, 0);
  conv.weight.data[0] += eps;
  const plus = lossOf();
  conv.weight.data[0] -= 2 * eps;
  const minus = lossOf();
  conv.weight.data[0] += eps;
  assert.ok(Math.abs(analytic - (plus - minus) / (2 * eps)) < 1e-6);
});

test("pooling, depthwise conv and batchnorm", () => {
  const img = m.makeImage(4, 4, 1);
  img.data.set([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]);
  const pool = new m.MaxPool2d(2);
  assert.deepEqual(Array.from(pool.forward(img).data), [6, 8, 14, 16]);
  const gradIn = pool.backward({ data: Float64Array.from([1, 1, 1, 1]), h: 2, w: 2, c: 1, label: -1 });
  assert.equal(gradIn.data.reduce((a, b) => a + b, 0), 4);
  const avg = new m.AvgPool2d(2);
  assert.equal(avg.forward(img).data[0], 3.5);
  const dw = new m.DepthwiseConv2d(1, 3, { seed: 1 });
  assert.equal(dw.forward(img).h, 4);
  const bn = new m.BatchNorm2d(1);
  const bnOut = bn.forward(img, true);
  assert.ok(Math.abs(m.imageMean(bnOut)) < 1e-9);
  assert.equal(bn.backward(bnOut).h, 4);
  assert.equal(m.globalAvgPool(img)[0], 8.5);
});

test("CNN forward and predict", () => {
  const cnn = new m.SimpleCNN({ imageSize: 12, numClasses: 4, channels: [4, 8], seed: 1, batchNorm: true });
  const img = m.renderShape(3, { size: 12, rng: new m.RNG(1) });
  assert.deepEqual(cnn.forward(img, false).shape, [1, 4]);
  const probs = cnn.predictProba(img);
  assert.ok(Math.abs(probs.reduce((a, b) => a + b, 0) - 1) < 1e-9);
  assert.match(cnn.summary(), /SimpleCNN/);
});

test("AdamW and SGD minimize a quadratic", () => {
  for (const makeOpt of [
    (p) => new m.AdamW(p, { lr: 0.05, weightDecay: 0 }),
    (p) => new m.SGD(p, { lr: 0.05, momentum: 0.9 }),
  ]) {
    const param = { data: Float64Array.from([3, -2]), grad: new Float64Array(2), name: "x", decay: false };
    const opt = makeOpt([param]);
    for (let i = 0; i < 200; i++) {
      param.grad[0] = 2 * param.data[0];
      param.grad[1] = 2 * param.data[1];
      opt.step();
    }
    assert.ok(Math.abs(param.data[0]) < 0.2 && Math.abs(param.data[1]) < 0.2);
  }
});

test("learning-rate schedules warm up then decay", () => {
  assert.ok(m.cosineSchedule(0, 100, 0.01, 0, 10) < 0.01);
  assert.ok(Math.abs(m.cosineSchedule(10, 100, 0.01, 0, 10) - 0.01) < 1e-9);
  assert.ok(m.cosineSchedule(100, 100, 0.01, 0.0001, 10) < 0.001);
  assert.ok(m.stepDecaySchedule(20, 0.1, 10) < m.stepDecaySchedule(0, 0.1, 10));
  assert.ok(m.oneCycleSchedule(30, 100, 0.01) > m.oneCycleSchedule(0, 100, 0.01));
  const es = new m.EarlyStopping(2, 0, "max");
  es.update(0.5); es.update(0.4);
  assert.equal(es.update(0.4), true);
});

test("label smoothing and grad clipping", () => {
  const dist = m.labelSmoothedDistribution(1, 4, 0.1);
  assert.ok(Math.abs(dist.reduce((a, b) => a + b, 0) - 1) < 1e-12);
  assert.ok(dist[1] > 0.9 && dist[0] > 0);
  const param = { data: new Float64Array(2), grad: Float64Array.from([3, 4]), name: "g", decay: true };
  assert.equal(m.clipGradNorm([param], 1), 5);
  assert.ok(Math.abs(m.gradNorm([param]) - 1) < 1e-9);
});

test("metrics: confusion, per-class, topk, calibration, auc", () => {
  const yTrue = [0, 1, 2, 2, 1, 0];
  const yPred = [0, 2, 2, 2, 1, 1];
  const matrix = m.confusionMatrix(yTrue, yPred, 3);
  assert.equal(matrix[2][2], 2);
  assert.ok(Math.abs(m.accuracyScore(yTrue, yPred) - 4 / 6) < 1e-12);
  const per = m.perClassMetrics(matrix);
  assert.equal(per[2].recall, 1);
  assert.ok(m.macroF1(matrix) > 0.5);
  assert.match(m.classificationReport(yTrue, yPred, 3, ["a", "b", "c"]), /accuracy/);
  assert.match(m.formatConfusionMatrix(matrix), /true/);
  const probs = [[0.8, 0.2], [0.3, 0.7]];
  assert.equal(m.topKAccuracy(probs, [0, 1], 1), 1);
  assert.ok(m.logLoss(probs, [0, 1]) > 0);
  assert.ok(m.expectedCalibrationError(probs, [0, 1]) >= 0);
  assert.equal(m.rocAuc([0.9, 0.8, 0.2, 0.1], [1, 1, 0, 0]), 1);
});

test("ViT learns synthetic shapes: loss drops, accuracy beats chance", () => {
  const { model, trainer, val } = getTrainedShapes();
  const history = trainer.history.records;
  assert.ok(history.at(-1).trainLoss < history[0].trainLoss * 0.6,
    `${history[0].trainLoss} -> ${history.at(-1).trainLoss}`);
  assert.ok(history.at(-1).trainAccuracy > history[0].trainAccuracy);
  const evaluation = m.evaluateModel(model, val, { numClasses: 4 });
  assert.ok(evaluation.accuracy >= 0.6, `val acc ${evaluation.accuracy}`);
  assert.equal(evaluation.confusion.length, 4);
  assert.ok(evaluation.macroF1 > 0.5);
});

test("CNN baseline learns synthetic shapes", () => {
  const rng = new m.RNG(42);
  const data = m.makeShapesDataset(30, { size: 12, numClasses: 4, rng });
  const { train, val } = m.stratifiedSplit(data, 0.25, rng);
  const cnn = new m.SimpleCNN({ imageSize: 12, numClasses: 4, channels: [8, 16], seed: 42 });
  const trainer = new m.Trainer(cnn, { lr: 0.003, weightDecay: 0.001, rng });
  trainer.fit(train, { epochs: 8, batchSize: 16, valData: val, cnn: true });
  const history = trainer.history.records;
  assert.ok(history.at(-1).trainLoss < history[0].trainLoss);
  assert.ok(history.at(-1).valAccuracy >= 0.55, `cnn val ${history.at(-1).valAccuracy}`);
});

test("ViT loss improves on digits-like data", () => {
  const rng = new m.RNG(7);
  const data = m.makeDigitsDataset(12, { size: 14, rng });
  const { train, val } = m.stratifiedSplit(data, 0.25, rng);
  const model = new m.VisionTransformer({
    imageSize: 14, patchSize: 7, numClasses: 10, dim: 24, depth: 2,
    numHeads: 4, mlpDim: 48, seed: 7,
  });
  const trainer = new m.Trainer(model, { lr: 0.005, weightDecay: 0.01, rng });
  trainer.fit(train, { epochs: 8, batchSize: 16, valData: val });
  const history = trainer.history.records;
  assert.ok(history.at(-1).trainLoss < history[0].trainLoss);
  assert.ok(history.at(-1).valAccuracy > 0.1, `digits val ${history.at(-1).valAccuracy}`);
});

test("trainer with mixup, cutmix and augmentation runs finite batches", () => {
  const rng = new m.RNG(21);
  const data = m.makeShapesDataset(8, { size: 8, numClasses: 4, rng });
  const model = smallViT();
  const trainer = new m.Trainer(model, {
    lr: 0.003, rng, mixupAlpha: 0.2, cutmixAlpha: 1.0, labelSmoothing: 0.1,
    augment: new m.AugmentPipeline({ rng, hflipP: 0.5, cropPadding: 1, colorJitter: 0.1 }),
  });
  for (let i = 0; i < 4; i++) {
    const result = trainer.trainBatch(data.slice(i * 8, i * 8 + 8));
    assert.ok(Number.isFinite(result.loss));
  }
  assert.ok(model.params().every((p) => p.data.every(Number.isFinite)));
});

test("attention rollout visualization data", () => {
  const { model, val } = getTrainedShapes();
  const img = val[0];
  const { rollout, patchMap, heatmap } = m.rolloutHeatmap(model, img);
  assert.equal(rollout.rows, 5);
  assert.equal(patchMap.h, 2);
  assert.equal(heatmap.h, 12);
  assert.ok(Math.max(...patchMap.data) <= 1 && Math.min(...patchMap.data) >= 0);
  assert.match(m.heatmapToAscii(patchMap), /./);
  assert.match(m.heatmapToSVG(patchMap, { title: "attn" }), /<svg/);
  assert.equal(m.overlayHeatmap(img, heatmap, 0.5).c, 3);
  const summary = m.attentionSummary(model, img);
  assert.equal(summary.layers.length, 2);
  assert.ok(summary.ranking[0].value >= summary.ranking.at(-1).value);
  const explanation = m.predictionExplanation(model, img, m.SHAPE_NAMES);
  assert.ok(explanation.confidence > 0);
  const occ = m.occlusionSensitivity(model, img);
  assert.equal(occ.data.length, 4);
});

test("checkpoint serialize, load and checksum tamper detection", () => {
  const { model, val } = getTrainedShapes();
  const json = m.checkpointToJSON(model, { meta: { note: "test" } });
  const fresh = new m.VisionTransformer({
    imageSize: 12, patchSize: 6, numClasses: 4, dim: 24, depth: 2,
    numHeads: 4, mlpDim: 48, seed: 999,
  });
  const result = m.loadCheckpoint(fresh, json);
  assert.equal(result.missing.length, 0);
  assert.equal(fresh.predict(val[0]), model.predict(val[0]));
  const tampered = JSON.parse(json);
  tampered.params[0].data[0] += 1;
  assert.throws(() => m.parseCheckpoint(tampered), /checksum/);
});

test("int8 quantization error is small and quantized model still predicts", () => {
  const { model, val } = getTrainedShapes();
  const data = Float64Array.from({ length: 100 }, (_, i) => Math.sin(i) * 0.5);
  const q = m.quantizeInt8(data);
  const restored = m.dequantizeInt8(q);
  const err = m.quantizationError(data, restored);
  assert.ok(err.maxError < 0.01);
  assert.ok(err.sqnrDb > 30);
  const perChannel = m.quantizePerChannel(data, 10, 10);
  assert.ok(m.quantizationError(data, m.dequantizePerChannel(perChannel)).maxError < 0.01);
  const asym = m.quantizeAsymmetric(data);
  assert.ok(m.quantizationError(data, m.dequantizeAsymmetric(asym)).maxError < 0.01);
  const quantized = m.quantizeModelParams(model.params());
  const fresh = new m.VisionTransformer({
    imageSize: 12, patchSize: 6, numClasses: 4, dim: 24, depth: 2,
    numHeads: 4, mlpDim: 48, seed: 999,
  });
  assert.ok(m.applyQuantizedParams(fresh, quantized) > 0);
  const agree = val.filter((img) => fresh.predict(img) === model.predict(img)).length / val.length;
  assert.ok(agree >= 0.8, `quantized agreement ${agree}`);
  assert.equal(m.modelSizeReport(model.params()).compressionRatioInt8, 8);
});

test("pruning, fake quant, EMA and TTA", () => {
  const data = Float64Array.from([0.01, -0.02, 0.5, -1, 0.03, 2]);
  const pruned = m.pruneWeights(data, 0.5);
  assert.ok(pruned.actualSparsity >= 0.4);
  assert.equal(m.fakeQuantize(data, 8).length, 6);
  const { model, val } = getTrainedShapes();
  const ema = new m.EMA(model, 0.9);
  ema.update(model);
  const restore = ema.applyTo(model);
  assert.ok(Number.isFinite(model.predictProba(val[0])[0]));
  restore();
  const tta = m.testTimeAugment(model, val[0]);
  assert.ok(Math.abs(tta.reduce((a, b) => a + b, 0) - 1) < 1e-9);
  const bench = m.benchmarkInference(model, val.slice(0, 8), 1);
  assert.ok(bench.msPerImage > 0);
});

test("distillation and focal loss helpers", () => {
  const logits = m.Tensor.fromArray2D([[2, 0, -1]], { requiresGrad: true });
  const loss = m.knowledgeDistillationLoss(logits, [0.7, 0.2, 0.1], [1, 0, 0], { temperature: 2 });
  assert.ok(Number.isFinite(loss.data[0]));
  loss.backward();
  assert.ok(logits.grad.some((g) => g !== 0));
  const focal = m.focalLoss(logits, 0);
  assert.ok(focal.value >= 0);
  assert.match(m.lossCurveAscii([{ trainLoss: 2 }, { trainLoss: 1 }, { trainLoss: 0.5 }]), /\*/);
  const pca = m.embeddingPCA2D([[1, 2, 3], [2, 3, 4], [5, 1, 0], [0, 0, 1]]);
  assert.equal(pca.length, 4);
  assert.equal(pca[0].length, 2);
});
