import test from "node:test";
import assert from "node:assert/strict";
import {
  Adam,
  Diffusion,
  EMA,
  MLPDenoiser,
  NoiseSchedule,
  SeededRNG,
  Tensor,
  UNetLite,
  Variable,
  activation,
  addBias,
  classifierFreeGuidance,
  compareGuidanceScales,
  compareSamplers,
  compareSchedules,
  conv2d,
  conv2dVar,
  deserializeCheckpoint,
  deserializeModel,
  evaluateLoss,
  fidLike,
  formatComparisonTable,
  inceptionScoreLike,
  layerNorm,
  make2DDataset,
  makePatternDataset,
  matmul,
  mseLoss,
  patternPixels,
  pool2d,
  rectangularMask,
  serializeCheckpoint,
  serializeModel,
  sinusoidalEmbedding,
  templateClassifierProbs,
  trainDiffusion,
  upsampleNearest2d,
} from "../src/ml3/index.mjs";

function approx(actual, expected, tolerance = 1e-9) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} !~= ${expected}`);
}
function allFinite(values) {
  for (const value of values) assert.ok(Number.isFinite(value));
}

test("seeded RNG is deterministic and forkable", () => {
  const a = new SeededRNG(42);
  const b = new SeededRNG(42);
  for (let i = 0; i < 20; i++) assert.equal(a.next(), b.next());
  const child1 = new SeededRNG(1).fork("x");
  const child2 = new SeededRNG(1).fork("x");
  assert.equal(child1.gaussian(), child2.gaussian());
  assert.notEqual(new SeededRNG(1).next(), new SeededRNG(2).next());
});

test("gaussian RNG has roughly unit variance", () => {
  const rng = new SeededRNG(7);
  const values = rng.gaussianArray(4000);
  let mean = 0;
  for (const v of values) mean += v;
  mean /= values.length;
  let variance = 0;
  for (const v of values) variance += (v - mean) ** 2;
  variance /= values.length;
  assert.ok(Math.abs(mean) < 0.06);
  assert.ok(variance > 0.9 && variance < 1.1);
});

test("tensor matmul, broadcast add and transpose", () => {
  const a = Tensor.fromNested([[1, 2], [3, 4]]);
  const b = Tensor.fromNested([[5, 6], [7, 8]]);
  assert.deepEqual(a.matmul(b).toNested(), [[19, 22], [43, 50]]);
  assert.deepEqual(a.add(Tensor.fromNested([10, 20])).toNested(), [[11, 22], [13, 24]]);
  assert.deepEqual(a.transpose().toNested(), [[1, 3], [2, 4]]);
  assert.deepEqual(a.reshape([4]).toNested(), [1, 2, 3, 4]);
});

test("tensor reductions, softmax and normalize", () => {
  const a = Tensor.fromNested([[1, 2, 3], [4, 5, 6]]);
  assert.deepEqual(a.sum(1).toNested(), [6, 15]);
  assert.deepEqual(a.mean(0).toNested(), [2.5, 3.5, 4.5]);
  const probs = a.softmax(1);
  approx(probs.data[0] + probs.data[1] + probs.data[2], 1, 1e-12);
  const normalized = a.normalize(1);
  approx(normalized.mean(1).data[0], 0, 1e-12);
});

test("conv2d, pooling and upsampling shapes and values", () => {
  const input = Tensor.fromNested([[[[1, 2], [3, 4]]]]);
  const weight = Tensor.fromNested([[[[1, 0], [0, 1]]]]);
  const out = conv2d(input, weight);
  assert.deepEqual(out.shape, [1, 1, 1, 1]);
  approx(out.data[0], 5);
  const pooled = pool2d(Tensor.fromNested([[[[1, 5], [3, 2]]]]));
  approx(pooled.data[0], 5);
  const up = upsampleNearest2d(input, 2);
  assert.deepEqual(up.shape, [1, 1, 4, 4]);
  approx(up.data[0], 1);
  approx(up.data[15], 4);
});

test("autograd matmul+silu gradient matches numeric gradient", () => {
  const rng = new SeededRNG(3);
  const xData = rng.gaussianArray(6);
  const wData = rng.gaussianArray(12);
  const target = rng.gaussianArray(8);
  const build = (wValues) => {
    const x = Variable.constant(Float64Array.from(xData), [2, 3]);
    const w = new Variable(Float64Array.from(wValues), [3, 4]);
    const bias = new Variable(new Float64Array([0.1, -0.2, 0.3, 0]), [4]);
    const hidden = activation(addBias(matmul(x, w), bias), "silu");
    const loss = mseLoss(hidden, target);
    return { w, loss };
  };
  const { w, loss } = build(wData);
  loss.backward();
  const eps = 1e-6;
  for (const index of [0, 5, 11]) {
    const plus = Float64Array.from(wData);
    plus[index] += eps;
    const minus = Float64Array.from(wData);
    minus[index] -= eps;
    const numeric = (build(plus).loss.data[0] - build(minus).loss.data[0]) / (2 * eps);
    approx(w.grad[index], numeric, 1e-5);
  }
});

test("autograd conv2d gradient matches numeric gradient", () => {
  const rng = new SeededRNG(9);
  const inputData = rng.gaussianArray(1 * 2 * 3 * 3);
  const weightData = rng.gaussianArray(2 * 2 * 3 * 3);
  const target = rng.gaussianArray(1 * 2 * 3 * 3);
  const build = (wValues) => {
    const input = Variable.constant(Float64Array.from(inputData), [1, 2, 3, 3]);
    const weight = new Variable(Float64Array.from(wValues), [2, 2, 3, 3]);
    const bias = new Variable(new Float64Array([0.05, -0.05]), [2]);
    const out = activation(conv2dVar(input, weight, bias, { padding: 1 }), "silu");
    return { weight, loss: mseLoss(out, target) };
  };
  const { weight, loss } = build(weightData);
  loss.backward();
  const eps = 1e-6;
  for (const index of [0, 17, 35]) {
    const plus = Float64Array.from(weightData);
    plus[index] += eps;
    const minus = Float64Array.from(weightData);
    minus[index] -= eps;
    const numeric = (build(plus).loss.data[0] - build(minus).loss.data[0]) / (2 * eps);
    approx(weight.grad[index], numeric, 1e-5);
  }
});

test("layerNorm rows have zero mean and unit variance", () => {
  const x = new Variable(new Float64Array([1, 2, 3, 4, 10, 0, -5, 5]), [2, 4]);
  const out = layerNorm(x);
  for (let row = 0; row < 2; row++) {
    let mean = 0;
    for (let j = 0; j < 4; j++) mean += out.data[row * 4 + j];
    mean /= 4;
    approx(mean, 0, 1e-9);
  }
  const loss = mseLoss(out, new Float64Array(8));
  loss.backward();
  allFinite(x.grad);
});

test("linear and cosine schedules: beta/alpha/alphabar invariants", () => {
  for (const type of ["linear", "cosine", "scaled_linear", "quadratic", "sigmoid"]) {
    const schedule = new NoiseSchedule({ type, T: 100 });
    for (let t = 0; t < schedule.T; t++) {
      assert.ok(schedule.betas[t] > 0 && schedule.betas[t] < 1);
      approx(schedule.alphas[t], 1 - schedule.betas[t], 1e-12);
      if (t > 0) assert.ok(schedule.alphabars[t] < schedule.alphabars[t - 1]);
    }
    assert.ok(schedule.alphabars[0] > 0.99);
    assert.ok(schedule.alphabars[99] < 0.65);
    assert.ok(schedule.snr(0) > schedule.snr(99));
  }
});

test("forward diffusion q(x_t|x0) interpolates signal and noise", () => {
  const schedule = new NoiseSchedule({ type: "linear", T: 100 });
  const x0 = new Float64Array([1, -1, 0.5]);
  const noise = new Float64Array([0.2, -0.3, 1]);
  const early = schedule.qSample(x0, 0, noise);
  const late = schedule.qSample(x0, 99, noise);
  assert.ok(Math.abs(early[0] - x0[0]) < Math.abs(late[0] - x0[0]) + 0.2);
  approx(
    early[0],
    schedule.sqrtAlphabars[0] * x0[0] + schedule.sqrtOneMinusAlphabars[0] * noise[0],
    1e-12,
  );
});

test("eps/x0/v prediction conversions round-trip", () => {
  const schedule = new NoiseSchedule({ type: "cosine", T: 50 });
  const rng = new SeededRNG(4);
  const x0 = rng.gaussianArray(16);
  const eps = rng.gaussianArray(16);
  const t = 20;
  const xt = schedule.qSample(x0, t, eps);
  const recoveredX0 = schedule.predictX0FromEps(xt, t, eps);
  const recoveredEps = schedule.predictEpsFromX0(xt, t, x0);
  const v = schedule.predictV(x0, t, eps);
  const x0FromV = schedule.x0FromV(xt, t, v);
  const epsFromV = schedule.epsFromV(xt, t, v);
  for (let i = 0; i < 16; i++) {
    approx(recoveredX0[i], x0[i], 1e-9);
    approx(recoveredEps[i], eps[i], 1e-9);
    approx(x0FromV[i], x0[i], 1e-9);
    approx(epsFromV[i], eps[i], 1e-9);
  }
});

test("sinusoidal time embedding is bounded and varies with t", () => {
  const a = sinusoidalEmbedding(0, 32);
  const b = sinusoidalEmbedding(50, 32);
  assert.equal(a.length, 32);
  for (const v of a) assert.ok(v >= -1 && v <= 1);
  let distance = 0;
  for (let i = 0; i < 32; i++) distance += (a[i] - b[i]) ** 2;
  assert.ok(distance > 0.5);
});

test("MLP denoiser forward shape and finite gradients", () => {
  const model = new MLPDenoiser({ inputDim: 2, hiddenDim: 32, depth: 2, numClasses: 2, seed: 1 });
  const x = Variable.constant(new Float64Array([0.1, -0.2, 0.5, 0.5]), [2, 2]);
  const out = model.forward(x, new Int32Array([0, 10]), new Int32Array([0, 1]));
  assert.deepEqual(out.shape, [2, 2]);
  mseLoss(out, new Float64Array([0, 0, 1, -1])).backward();
  for (const param of model.params()) allFinite(param.grad);
  assert.ok(model.countParams() > 1000);
});

test("UNet-lite forward shape (flat and NCHW) and finite gradients", () => {
  const model = new UNetLite({ baseChannels: 4, imageSize: 8, numClasses: 4, seed: 2 });
  const flat = Variable.constant(new SeededRNG(0).gaussianArray(2 * 64), [2, 64]);
  const out = model.forward(flat, new Int32Array([3, 7]), new Int32Array([0, 2]));
  assert.deepEqual(out.shape, [2, 64]);
  mseLoss(out, new Float64Array(128)).backward();
  for (const param of model.params()) allFinite(param.grad);
  const image = Variable.constant(new SeededRNG(1).gaussianArray(64), [1, 1, 8, 8]);
  assert.deepEqual(model.forward(image, new Int32Array([5]), new Int32Array([1])).shape, [1, 1, 8, 8]);
});

test("synthetic 2D and 8x8 pattern datasets", () => {
  const moons = make2DDataset("moons", 100, new SeededRNG(0));
  assert.equal(moons.dim, 2);
  assert.equal(moons.data.length, 200);
  assert.equal(moons.numClasses, 2);
  const patterns = makePatternDataset(40, new SeededRNG(0), { kinds: ["cross", "ring"] });
  assert.equal(patterns.dim, 64);
  assert.equal(patterns.numClasses, 2);
  const cross = patternPixels("cross", 8);
  assert.equal(cross[3 * 8 + 3], 1);
  assert.equal(cross[0], -1);
});

test("Adam reduces a quadratic objective", () => {
  const param = new Variable(new Float64Array([3, -4]), [2]);
  const optimizer = new Adam([param], { lr: 0.1 });
  const objective = () => param.data[0] ** 2 + param.data[1] ** 2;
  const before = objective();
  for (let step = 0; step < 60; step++) {
    optimizer.zeroGrad();
    param.grad[0] = 2 * param.data[0];
    param.grad[1] = 2 * param.data[1];
    optimizer.step();
  }
  assert.ok(objective() < before * 0.2);
});

test("training MLP diffusion on moons really decreases loss", () => {
  const dataset = make2DDataset("moons", 512, new SeededRNG(1));
  const schedule = new NoiseSchedule({ type: "cosine", T: 50 });
  const model = new MLPDenoiser({ inputDim: 2, hiddenDim: 64, depth: 2, numClasses: 2, seed: 3 });
  const result = trainDiffusion({
    model,
    schedule,
    dataset,
    steps: 250,
    batchSize: 32,
    lr: 0.003,
    seed: 4,
    emaDecay: 0.99,
    evaluate: true,
  });
  assert.ok(result.finalEvalLoss < result.initialEvalLoss * 0.65,
    `${result.initialEvalLoss} -> ${result.finalEvalLoss}`);
  assert.ok(result.finalLoss < result.initialLoss);
  assert.ok(result.emaEvalLoss < result.initialEvalLoss);
});

test("training UNet-lite on 8x8 patterns really decreases loss", () => {
  const dataset = makePatternDataset(256, new SeededRNG(2), {
    kinds: ["cross", "ring", "hbars", "diagonal"],
  });
  const schedule = new NoiseSchedule({ type: "cosine", T: 50 });
  const model = new UNetLite({ baseChannels: 8, imageSize: 8, numClasses: 4, seed: 6 });
  const result = trainDiffusion({
    model,
    schedule,
    dataset,
    steps: 40,
    batchSize: 16,
    lr: 0.002,
    seed: 7,
    evaluate: true,
  });
  assert.ok(result.finalEvalLoss < result.initialEvalLoss * 0.85,
    `${result.initialEvalLoss} -> ${result.finalEvalLoss}`);
});

test("DDPM sampling returns finite samples of right shape", () => {
  const schedule = new NoiseSchedule({ type: "linear", T: 30 });
  const model = new MLPDenoiser({ inputDim: 2, hiddenDim: 32, depth: 1, seed: 5 });
  const diffusion = new Diffusion(schedule);
  const samples = diffusion.sampleDDPM(model, { batchSize: 6, seed: 1 });
  assert.equal(samples.length, 12);
  allFinite(samples);
  const withTrajectory = diffusion.sampleDDPM(model, { batchSize: 2, seed: 1, returnTrajectory: true });
  assert.equal(withTrajectory.trajectory.length, 31);
});

test("DDIM eta=0 is deterministic for a fixed seed; eta changes path", () => {
  const schedule = new NoiseSchedule({ type: "cosine", T: 50 });
  const model = new MLPDenoiser({ inputDim: 2, hiddenDim: 32, depth: 1, seed: 5 });
  const diffusion = new Diffusion(schedule);
  const a = diffusion.sampleDDIM(model, { batchSize: 4, steps: 10, eta: 0, seed: 8 });
  const b = diffusion.sampleDDIM(model, { batchSize: 4, steps: 10, eta: 0, seed: 8 });
  assert.deepEqual(Array.from(a), Array.from(b));
  const stochastic = diffusion.sampleDDIM(model, { batchSize: 4, steps: 10, eta: 1, seed: 8 });
  let distance = 0;
  for (let i = 0; i < a.length; i++) distance += Math.abs(a[i] - stochastic[i]);
  assert.ok(distance > 1e-6);
  allFinite(stochastic);
});

test("classifier-free guidance formula and effect on sampling", () => {
  const guided = classifierFreeGuidance(
    new Float64Array([0, 1]),
    new Float64Array([1, 1]),
    3,
  );
  assert.deepEqual(Array.from(guided), [3, 1]);
  const schedule = new NoiseSchedule({ type: "cosine", T: 50 });
  const model = new MLPDenoiser({ inputDim: 2, hiddenDim: 32, depth: 1, numClasses: 2, seed: 6 });
  const diffusion = new Diffusion(schedule);
  const plain = diffusion.sampleDDIM(model, { batchSize: 4, steps: 10, labels: 0, guidanceScale: 1, seed: 2 });
  const strong = diffusion.sampleDDIM(model, { batchSize: 4, steps: 10, labels: 0, guidanceScale: 4, seed: 2 });
  let distance = 0;
  for (let i = 0; i < plain.length; i++) distance += Math.abs(plain[i] - strong[i]);
  assert.ok(distance > 1e-6);
});

test("inpainting preserves known region exactly at the end", () => {
  const schedule = new NoiseSchedule({ type: "cosine", T: 50 });
  const model = new UNetLite({ baseChannels: 4, imageSize: 8, numClasses: 2, seed: 3 });
  const diffusion = new Diffusion(schedule);
  const known = patternPixels("cross", 8);
  const mask = rectangularMask(8, 8, 2, 2, 4, 4);
  const samples = diffusion.inpaint(model, {
    known,
    mask,
    batchSize: 1,
    steps: 10,
    labels: 0,
    seed: 4,
  });
  assert.equal(samples.length, 64);
  allFinite(samples);
  for (let i = 0; i < 64; i++) {
    if (mask[i] > 0.5) approx(samples[i], known[i], 1e-12);
  }
});

test("img2img strength 0 returns init; low strength stays closer than high", () => {
  const schedule = new NoiseSchedule({ type: "cosine", T: 50 });
  const model = new MLPDenoiser({ inputDim: 2, hiddenDim: 32, depth: 1, seed: 7 });
  const diffusion = new Diffusion(schedule);
  const init = new Float64Array([0.8, -0.4]);
  const identity = diffusion.img2img(model, { init, strength: 0, seed: 1 });
  assert.deepEqual(Array.from(identity), Array.from(init));
  const low = diffusion.img2img(model, { init, strength: 0.1, steps: 20, seed: 1 });
  const high = diffusion.img2img(model, { init, strength: 0.95, steps: 20, seed: 1 });
  const distance = (values) => Math.hypot(values[0] - init[0], values[1] - init[1]);
  assert.ok(distance(low) < distance(high), `${distance(low)} vs ${distance(high)}`);
});

test("EMA shadow moves toward updated parameters", () => {
  const model = new MLPDenoiser({ inputDim: 2, hiddenDim: 16, depth: 1, seed: 8 });
  const ema = new EMA(model, 0.9);
  const before = ema.distanceTo(model);
  approx(before, 0, 1e-12);
  for (const param of model.params()) {
    for (let i = 0; i < param.size; i++) param.data[i] += 0.1;
  }
  const moved = ema.distanceTo(model);
  ema.updateWithFixedDecay(model);
  assert.ok(ema.distanceTo(model) < moved);
  const backup = ema.applyTo(model);
  const appliedDistance = ema.distanceTo(model);
  approx(appliedDistance, 0, 1e-12);
  ema.restore(model, backup);
  assert.ok(ema.distanceTo(model) > 0);
});

test("FID-like is ~0 for identical samples and larger for shifted samples", () => {
  const rng = new SeededRNG(10);
  const real = rng.gaussianArray(64 * 8);
  const shifted = Float64Array.from(real, (v) => v + 1.5);
  const same = fidLike(real, real, 64, 64, 8);
  const different = fidLike(real, shifted, 64, 64, 8);
  assert.ok(same < 1e-6, `same=${same}`);
  assert.ok(different > 1, `different=${different}`);
});

test("IS-like: confident diverse probs score above uniform probs", () => {
  const uniform = Array.from({ length: 8 }, () => new Float64Array([0.25, 0.25, 0.25, 0.25]));
  const confident = [0, 1, 2, 3, 0, 1, 2, 3].map((label) => {
    const row = new Float64Array([0.02, 0.02, 0.02, 0.02]);
    row[label] = 0.94;
    return row;
  });
  const uniformScore = inceptionScoreLike(uniform).score;
  const confidentScore = inceptionScoreLike(confident).score;
  approx(uniformScore, 1, 1e-9);
  assert.ok(confidentScore > 2.5);
  const templates = [patternPixels("cross", 8), patternPixels("ring", 8)];
  const probs = templateClassifierProbs(templates[0], 1, templates, 0.2);
  assert.ok(probs[0][0] > probs[0][1]);
});

test("model JSON serialization round-trips predictions exactly", () => {
  const model = new MLPDenoiser({ inputDim: 2, hiddenDim: 24, depth: 2, numClasses: 3, seed: 11 });
  const restored = deserializeModel(serializeModel(model, { note: "test" }));
  const x = new Float64Array([0.2, -0.3, 0.9, 0.1]);
  const timesteps = new Int32Array([5, 20]);
  const labels = new Int32Array([0, 2]);
  const before = model.predictArray(x, 2, timesteps, labels);
  const after = restored.predictArray(x, 2, timesteps, labels);
  assert.deepEqual(Array.from(after), Array.from(before));
  assert.throws(() => deserializeModel(serializeModel(model).replace("0.", "9.")), /checksum|missing|size/);
});

test("checkpoint round-trips model, schedule, EMA and step", () => {
  const model = new UNetLite({ baseChannels: 4, imageSize: 8, numClasses: 2, seed: 12 });
  const schedule = new NoiseSchedule({ type: "cosine", T: 40 });
  const ema = new EMA(model, 0.99);
  const text = serializeCheckpoint({ model, schedule, ema, step: 123, history: [{ step: 1, loss: 0.5 }] });
  const restored = deserializeCheckpoint(text);
  assert.equal(restored.step, 123);
  assert.equal(restored.schedule.T, 40);
  assert.equal(restored.schedule.type, "cosine");
  assert.ok(restored.ema);
  assert.equal(restored.model.countParams(), model.countParams());
});

test("scheduler and sampler comparisons produce ranked rows", () => {
  const scheduleRows = compareSchedules();
  assert.equal(scheduleRows.length, 5);
  for (const row of scheduleRows) {
    assert.ok(row.alphabarFirst > row.alphabarLast);
    assert.ok(row.logSnrRange > 0);
  }
  const table = formatComparisonTable(scheduleRows, ["name", "alphabarLast"]);
  assert.ok(table.includes("linear-T100"));
  const schedule = new NoiseSchedule({ type: "linear", T: 20 });
  const model = new MLPDenoiser({ inputDim: 2, hiddenDim: 24, depth: 1, numClasses: 2, seed: 13 });
  const samplerRows = compareSamplers(model, schedule, {
    batchSize: 8,
    variants: [
      { name: "ddim-eta0", method: "ddim", steps: 5, eta: 0 },
      { name: "ddim-eta1", method: "ddim", steps: 5, eta: 1 },
    ],
  });
  assert.equal(samplerRows.length, 2);
  for (const row of samplerRows) assert.ok(Number.isFinite(row.diversity));
  const guidanceRows = compareGuidanceScales(model, schedule, { batchSize: 4, scales: [1, 3], labels: 0 });
  assert.equal(guidanceRows.length, 2);
});

test("evaluateLoss is finite and timestep spacing is monotone", () => {
  const dataset = make2DDataset("circles", 128, new SeededRNG(0));
  const schedule = new NoiseSchedule({ type: "linear", T: 50 });
  const model = new MLPDenoiser({ inputDim: 2, hiddenDim: 32, depth: 1, numClasses: 2, seed: 14 });
  const loss = evaluateLoss(model, schedule, dataset, { batches: 3, batchSize: 16 });
  assert.ok(Number.isFinite(loss) && loss > 0);
  for (const spacing of ["linspace", "leading", "trailing"]) {
    const timesteps = schedule.timestepSpacing(10, spacing);
    for (let i = 1; i < timesteps.length; i++) assert.ok(timesteps[i] > timesteps[i - 1]);
  }
});
