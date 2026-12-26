import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  Rng, Tensor, Linear, Sequential, Activation, LayerNorm, Dropout,
  Conv2dLite, UpsampleNearest, Adam, SGD, EMA, clipGradNorm, gradNorm,
  bceWithLogits, gradientPenalty, wganCriticLoss, hingeDiscriminator,
  sampleGaussianMixture, sampleMoons, samplePatterns8x8, sampleDigits8x8,
  Dataset, sampleLatent, buildMlpGan, buildConditionalGan, buildConvGan8x8,
  GanTrainer, interpolateLatent, truncateLatent, modeCoverage, fidLike,
  mmdRbf, discriminatorAuc, precisionRecall, conditionalAccuracy,
  serializeModel, loadModel, serializeGan, loadGan, checkpointSummary,
  gradCheck, asciiRender8x8, digitPattern8x8, evaluateSamples,
} from '../src/ml5/index.mjs';
const avg = (values) => values.reduce((a, b) => a + b, 0) / values.length;
test('rng is deterministic and gaussian statistics are sane', () => {
  const a = new Rng(123);
  const b = new Rng(123);
  for (let i = 0; i < 20; i++) assert.equal(a.next(), b.next());
  const rng = new Rng('gauss');
  const values = Array.from({ length: 4000 }, () => rng.gaussian(2, 0.5));
  assert.ok(Math.abs(avg(values) - 2) < 0.05);
  const shuffled = new Rng(5).shuffle([1, 2, 3, 4, 5]);
  assert.deepEqual([...shuffled].sort(), [1, 2, 3, 4, 5]);
});
test('tensor autograd matches finite differences incl broadcast and matmul', () => {
  const rng = new Rng(9);
  const x = Tensor.randn([4, 3], rng, 0.7);
  const w = Tensor.randn([3, 2], rng, 0.7);
  const bias = Tensor.randn([1, 2], rng, 0.3);
  const lossFn = () => x.matmul(w).add(bias).tanh().square().meanAll()
    .add(x.leakyRelu(0.2).sumAll().scale(0.01));
  const report = gradCheck(lossFn, [x, w, bias], { tolerance: 1e-4 });
  assert.ok(report.passed, JSON.stringify(report));
  const a = Tensor.fromArray([[1, 2], [3, 4]]);
  const joined = a.concatCols(a.scale(2)).sliceCols(1, 3);
  assert.deepEqual(joined.toArray(), [[2, 2], [4, 6]]);
  const probs = Tensor.fromArray([[1, 2, 3]]).softmaxRows();
  assert.ok(Math.abs(probs.data.reduce((s, v) => s + v, 0) - 1) < 1e-9);
});
test('double backprop: WGAN-GP penalty gradient matches finite differences', () => {
  const rng = new Rng(21);
  const critic = new Sequential([
    new Linear(2, 8, { rng }),
    new Activation('leakyRelu'),
    new Linear(8, 1, { rng }),
  ]);
  const real = Tensor.fromArray([[0, 0], [1, 0.5], [-1, 1]]);
  const fake = Tensor.fromArray([[0.4, -0.2], [0.1, 0.9], [-0.5, 0]]);
  const lossFn = () => gradientPenalty((input) => critic.forward(input), real, fake, {
    rng: new Rng(4),
    lambda: 10,
  });
  const report = gradCheck(lossFn, critic.parameters(), {
    tolerance: 5e-3,
    maxPerParam: 6,
    eps: 1e-5,
  });
  assert.ok(report.passed, JSON.stringify(report));
  assert.ok(lossFn().item() >= 0);
});
test('losses have known values', () => {
  const logits = Tensor.fromArray([[0], [0]]);
  assert.ok(Math.abs(bceWithLogits(logits, [[1], [0]]).item() - Math.LN2) < 1e-9);
  const wgan = wganCriticLoss(Tensor.fromArray([[2], [2]]), Tensor.fromArray([[0], [1]]));
  assert.equal(wgan.item(), -1.5);
  const hinge = hingeDiscriminator(Tensor.fromArray([[2]]), Tensor.fromArray([[-2]]));
  assert.equal(hinge.item(), 0);
});
test('adam minimises a quadratic and grad clipping bounds the norm', () => {
  const param = Tensor.fromArray([[3, -4]]);
  const optimizer = new Adam([param], { lr: 0.1 });
  for (let i = 0; i < 200; i++) {
    param.zeroGrad();
    param.square().sumAll().backward();
    optimizer.step();
  }
  assert.ok(param.norm() < 0.2, `norm ${param.norm()}`);
  param.grad.set([30, 40]);
  const before = clipGradNorm([param], 5);
  assert.equal(before, 50);
  assert.ok(Math.abs(gradNorm([param]) - 5) < 1e-9);
  const sgdParam = Tensor.fromArray([[1]]);
  const sgd = new SGD([sgdParam], { lr: 0.1, momentum: 0.9 });
  sgdParam.grad.set([1]);
  sgd.step();
  assert.ok(sgdParam.data[0] < 1);
});
test('layers: layernorm, dropout eval identity, conv-lite and upsample shapes', () => {
  const rng = new Rng(31);
  const x = Tensor.randn([5, 8], rng);
  const normed = new LayerNorm(8).forward(x);
  for (const row of normed.toArray()) {
    assert.ok(Math.abs(avg(row)) < 1e-9);
  }
  const dropout = new Dropout(0.5, rng);
  dropout.eval();
  assert.deepEqual(dropout.forward(x).toArray(), x.toArray());
  const conv = new Conv2dLite({
    inChannels: 1, outChannels: 4, height: 8, width: 8, kernel: 3, stride: 2, padding: 1, rng,
  });
  const image = Tensor.randn([3, 64], rng, 0.5);
  const feature = conv.forward(image);
  assert.deepEqual(feature.shape, [3, 64]);
  feature.square().meanAll().backward();
  assert.ok(conv.weight.gradNorm() > 0);
  const up = new UpsampleNearest(4, 4, 4, 2);
  assert.deepEqual(up.forward(feature).shape, [3, 256]);
});
test('synthetic data shapes, labels and 8x8 patterns', () => {
  const rng = new Rng(41);
  const gaussians = sampleGaussianMixture(200, { rng, modes: 8 });
  assert.equal(gaussians.data.length, 200);
  assert.equal(gaussians.centers.length, 8);
  const moons = sampleMoons(100, { rng });
  assert.deepEqual([...new Set(moons.labels)].sort(), [0, 1]);
  const patterns = samplePatterns8x8(100, { rng, balanced: true });
  assert.equal(patterns.data[0].length, 64);
  assert.ok(patterns.data.flat().every((v) => v >= -1 && v <= 1));
  const digits = sampleDigits8x8(50, { rng, balanced: true });
  assert.equal(new Set(digits.labels).size, 10);
  assert.equal(digitPattern8x8(8).length, 64);
  assert.equal(asciiRender8x8(digitPattern8x8(8)).split('\n').length, 8);
  const dataset = new Dataset(patterns.data, patterns.labels);
  assert.equal(dataset.randomBatch(16, rng).tensor.shape[0], 16);
});
test('metrics: perfect coverage, zero FID for identical data, AUC ordering', () => {
  const centers = [[-1, 0], [1, 0]];
  const samples = [[-1, 0.01], [-0.99, 0], [1, -0.01], [0.99, 0.02]];
  const coverage = modeCoverage(samples, centers, { radius: 0.5 });
  assert.equal(coverage.coverage, 1);
  assert.equal(coverage.withinRadiusFraction, 1);
  const rows = Array.from({ length: 40 }, (_, i) => [Math.sin(i), Math.cos(i * 0.7)]);
  assert.ok(fidLike(rows, rows) < 1e-4);
  const shifted = rows.map(([a, b]) => [a + 2, b]);
  assert.ok(fidLike(rows, shifted) > 3);
  assert.ok(mmdRbf(rows, rows).mmd < 1e-9);
  assert.equal(discriminatorAuc([2, 3], [-1, 0]), 1);
  assert.equal(discriminatorAuc([-1, 0], [2, 3]), 0);
  const pr = precisionRecall(rows, rows, 3);
  assert.equal(pr.precision, 1);
  assert.equal(pr.recall, 1);
});
test('EMA tracks parameters and apply/restore round-trips', () => {
  const param = Tensor.fromArray([[0, 0]]);
  const ema = new EMA([param], 0.5);
  param.data.set([2, 4]);
  ema.updateExact();
  assert.deepEqual(Array.from(ema.shadow[0]), [1, 2]);
  ema.applyTo();
  assert.deepEqual(Array.from(param.data), [1, 2]);
  ema.restore();
  assert.deepEqual(Array.from(param.data), [2, 4]);
});
test('serialization round-trip is exact and tampering is detected', () => {
  const rng = new Rng(51);
  const { generator, discriminator } = buildMlpGan({ latentDim: 4, hidden: [16], rng });
  const text = serializeGan(generator, discriminator, { note: 'test' });
  const summary = checkpointSummary(text);
  assert.ok(summary.generatorParameters > 0);
  const fresh = buildMlpGan({ latentDim: 4, hidden: [16], rng: new Rng(999) });
  const meta = loadGan(fresh.generator, fresh.discriminator, text);
  assert.equal(meta.note, 'test');
  const z = sampleLatent(4, 4, new Rng(1));
  assert.deepEqual(fresh.generator.forward(z).toArray(), generator.forward(z).toArray());
  const tampered = text.replace('"note":"test"', '"note":"evil"');
  assert.throws(() => loadGan(fresh.generator, fresh.discriminator, tampered), /checksum/);
  const modelText = serializeModel(generator, {});
  const other = buildMlpGan({ latentDim: 4, hidden: [16], rng: new Rng(5) }).generator;
  loadModel(other, modelText);
  assert.deepEqual(other.forward(z).toArray(), generator.forward(z).toArray());
});
test('latent interpolation endpoints, slerp norm and truncation', () => {
  const start = Tensor.fromArray([[1, 0, 0]]);
  const end = Tensor.fromArray([[0, 1, 0]]);
  start.requiresGrad = false;
  end.requiresGrad = false;
  const linear = interpolateLatent(start, end, 5, 'linear');
  assert.deepEqual(linear[0].toArray(), [[1, 0, 0]]);
  assert.deepEqual(linear[4].toArray(), [[0, 1, 0]]);
  assert.deepEqual(linear[2].toArray(), [[0.5, 0.5, 0]]);
  const slerp = interpolateLatent(start, end, 5, 'slerp');
  for (const point of slerp) assert.ok(Math.abs(point.norm() - 1) < 1e-9);
  const truncated = truncateLatent(Tensor.fromArray([[2, -2]]), 0.5);
  assert.deepEqual(truncated.toArray(), [[1, -1]]);
});
test('MLP GAN on 8 gaussians: FID drops and modes get covered', () => {
  const rng = new Rng(42);
  const { data, centers } = sampleGaussianMixture(2048, {
    rng: rng.fork('data'), modes: 8, radius: 2, std: 0.15,
  });
  const { generator, discriminator } = buildMlpGan({
    latentDim: 4, outputDim: 2, hidden: [32, 32], rng: rng.fork('model'),
  });
  const trainer = new GanTrainer(generator, discriminator, {
    rng: rng.fork('train'), lr: 0.002, featureMatchingWeight: 2, emaDecay: 0.99,
  });
  const fidBefore = fidLike(data.slice(0, 512), trainer.sample(512).rows);
  const history = trainer.trainSteps(new Dataset(data), 400, 32);
  assert.ok(history.every((h) => Number.isFinite(h.discriminatorLoss)
    && Number.isFinite(h.generatorLoss)));
  const rows = trainer.sample(512).rows;
  const fidAfter = fidLike(data.slice(0, 512), rows);
  assert.ok(fidAfter < fidBefore * 0.5, `fid ${fidBefore} -> ${fidAfter}`);
  const coverage = modeCoverage(rows, centers, { radius: 0.6 });
  assert.ok(coverage.coverage >= 0.75, `coverage ${coverage.coverage}`);
  const report = trainer.evaluate(data.slice(0, 256), { count: 256, centers });
  assert.ok(Number.isFinite(report.fidLike));
  assert.ok(report.modeCoverage.coverage >= 0.5);
  const emaRows = trainer.sample(32, { ema: true }).rows;
  assert.ok(emaRows.flat().every(Number.isFinite));
  const interp = trainer.interpolate(6, 'slerp');
  assert.equal(interp.rows.length, 6);
});
test('moons GAN improves FID', () => {
  const rng = new Rng(11);
  const { data } = sampleMoons(2048, { rng: rng.fork('d'), noise: 0.05 });
  const scaled = data.map((row) => [row[0] * 2, row[1] * 2]);
  const { generator, discriminator } = buildMlpGan({
    latentDim: 4, outputDim: 2, hidden: [32, 32], rng: rng.fork('m'),
  });
  const trainer = new GanTrainer(generator, discriminator, {
    rng: rng.fork('t'), lr: 0.002, featureMatchingWeight: 2,
  });
  const fidBefore = fidLike(scaled.slice(0, 256), trainer.sample(256).rows);
  trainer.trainSteps(new Dataset(scaled), 300, 32);
  const fidAfter = fidLike(scaled.slice(0, 256), trainer.sample(256).rows);
  assert.ok(fidAfter < fidBefore * 0.6, `fid ${fidBefore} -> ${fidAfter}`);
});
test('conditional GAN learns class-to-mode mapping', () => {
  const rng = new Rng(42);
  const { data, labels, centers } = sampleGaussianMixture(2048, {
    rng: rng.fork('data'), modes: 8, radius: 2, std: 0.15,
  });
  const { generator, discriminator } = buildConditionalGan({
    latentDim: 4, outputDim: 2, classes: 8, hidden: [32, 32], rng: rng.fork('model'),
  });
  const trainer = new GanTrainer(generator, discriminator, {
    rng: rng.fork('train'), lr: 0.002, classes: 8,
  });
  trainer.trainSteps(new Dataset(data, labels), 400, 32);
  const generated = trainer.sample(512);
  const accuracy = conditionalAccuracy(generated.rows, generated.labels, centers);
  assert.ok(accuracy > 0.5, `conditional accuracy ${accuracy}`);
  const coverage = modeCoverage(generated.rows, centers, { radius: 0.6 });
  assert.equal(coverage.coverage, 1);
});
test('WGAN-GP training: critic loss drops, penalty finite', () => {
  const rng = new Rng(42);
  const { data } = sampleGaussianMixture(1024, {
    rng: rng.fork('data'), modes: 8, radius: 2, std: 0.15,
  });
  const { generator, discriminator } = buildMlpGan({
    latentDim: 4, outputDim: 2, hidden: [32, 32], rng: rng.fork('model'),
  });
  const trainer = new GanTrainer(generator, discriminator, {
    rng: rng.fork('train'), loss: 'wgan-gp', lr: 0.001, nCritic: 3,
  });
  const history = trainer.trainSteps(new Dataset(data), 80, 32);
  const first = avg(history.slice(0, 10).map((h) => h.discriminatorLoss));
  const last = avg(history.slice(-10).map((h) => h.discriminatorLoss));
  assert.ok(last < first, `critic loss ${first} -> ${last}`);
  assert.ok(history.every((h) => Number.isFinite(h.gradientPenalty)
    && h.gradientPenalty >= 0));
});
test('conv GAN on 8x8 patterns trains and discriminator loss drops', () => {
  const rng = new Rng(7);
  const { data, labels } = samplePatterns8x8(1024, { rng: rng.fork('d'), balanced: true });
  const { generator, discriminator } = buildConvGan8x8({
    latentDim: 8, classes: 10, rng: rng.fork('m'),
  });
  const trainer = new GanTrainer(generator, discriminator, {
    rng: rng.fork('t'), lr: 0.001, classes: 10,
  });
  const history = trainer.trainSteps(new Dataset(data, labels), 40, 32);
  const first = avg(history.slice(0, 8).map((h) => h.discriminatorLoss));
  const last = avg(history.slice(-8).map((h) => h.discriminatorLoss));
  assert.ok(last < first, `discriminator loss ${first} -> ${last}`);
  const rows = trainer.sample(64).rows;
  assert.equal(rows[0].length, 64);
  assert.ok(rows.flat().every((v) => v >= -1 && v <= 1));
  const report = evaluateSamples(data.slice(0, 128), rows);
  assert.ok(Number.isFinite(report.fidLike));
});
test('discriminator-only training loss decreases on patterns', () => {
  const rng = new Rng(3);
  const { data } = samplePatterns8x8(512, { rng: rng.fork('d'), balanced: true });
  const { generator, discriminator } = buildConvGan8x8({ latentDim: 8, rng: rng.fork('m') });
  const trainer = new GanTrainer(generator, discriminator, {
    rng: rng.fork('t'), lr: 0.001,
  });
  const dataset = new Dataset(data);
  const losses = [];
  for (let i = 0; i < 25; i++) {
    const batch = dataset.randomBatch(32, trainer.rng);
    losses.push(trainer.trainDiscriminatorStep(batch.tensor).discriminatorLoss);
  }
  assert.ok(avg(losses.slice(-5)) < avg(losses.slice(0, 5)) - 0.05,
    `${avg(losses.slice(0, 5))} -> ${avg(losses.slice(-5))}`);
});
test('same seed training is fully deterministic', () => {
  const run = () => {
    const rng = new Rng(99);
    const { data } = sampleGaussianMixture(512, { rng: rng.fork('d'), modes: 4 });
    const { generator, discriminator } = buildMlpGan({
      latentDim: 3, outputDim: 2, hidden: [16, 16], rng: rng.fork('m'),
    });
    const trainer = new GanTrainer(generator, discriminator, {
      rng: rng.fork('t'), lr: 0.002,
    });
    return trainer.trainSteps(new Dataset(data), 30, 32)
      .map((h) => [h.discriminatorLoss, h.generatorLoss]);
  };
  assert.deepEqual(run(), run());
});
test('trainer checkpoint restores identical samples', () => {
  const rng = new Rng(77);
  const { data } = sampleMoons(256, { rng: rng.fork('d') });
  const { generator, discriminator } = buildMlpGan({
    latentDim: 3, outputDim: 2, hidden: [16], rng: rng.fork('m'),
  });
  const trainer = new GanTrainer(generator, discriminator, { rng: rng.fork('t'), lr: 0.002 });
  trainer.trainSteps(new Dataset(data), 10, 32);
  const checkpoint = trainer.checkpoint();
  const latent = sampleLatent(8, 3, new Rng(1));
  const before = trainer.sample(8, { latent }).rows;
  const fresh = buildMlpGan({ latentDim: 3, outputDim: 2, hidden: [16], rng: new Rng(5) });
  const restored = new GanTrainer(fresh.generator, fresh.discriminator, { rng: new Rng(2) });
  restored.loadCheckpoint(checkpoint);
  assert.deepEqual(restored.sample(8, { latent }).rows, before);
  assert.equal(restored.stepCount, 10);
});
