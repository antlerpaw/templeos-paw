import test from "node:test";
import assert from "node:assert/strict";
import * as ml from "../src/ml/index.mjs";

const approx = (actual, expected, tol = 1e-6) => {
  assert.ok(Math.abs(actual - expected) <= tol, `${actual} != ${expected}`);
};

test("seeded rng is deterministic", () => {
  const a = new ml.Rng(42);
  const b = new ml.Rng(42);
  const seqA = Array.from({ length: 20 }, () => a.next());
  const seqB = Array.from({ length: 20 }, () => b.next());
  assert.deepEqual(seqA, seqB);
  const shuffled = new ml.Rng(7).shuffle([1, 2, 3, 4, 5]);
  assert.deepEqual([...shuffled].sort(), [1, 2, 3, 4, 5]);
  approx(new ml.Rng(1).gaussianArray(4000).reduce((s, v) => s + v, 0) / 4000, 0, 0.08);
});

test("tensor matrix ops and broadcasting", () => {
  const a = ml.Tensor.from([[1, 2], [3, 4]]);
  const b = ml.Tensor.from([[5, 6], [7, 8]]);
  assert.deepEqual(a.matmul(b).toArray(), [[19, 22], [43, 50]]);
  assert.deepEqual(a.add(ml.Tensor.from([10, 20])).toArray(), [[11, 22], [13, 24]]);
  assert.deepEqual(a.T.toArray(), [[1, 3], [2, 4]]);
  approx(a.sum().item(), 10);
  assert.deepEqual(a.mean(0).toArray(), [2, 3]);
  assert.deepEqual(a.reshape([4]).toArray(), [1, 2, 3, 4]);
  assert.deepEqual(ml.concat([a, b], 0).shape, [4, 2]);
  assert.deepEqual(ml.stack([a, b]).shape, [2, 2, 2]);
  approx(ml.determinant(a), -2);
  const inv = ml.matrixInverse(a);
  assert.ok(a.matmul(inv).equals(ml.Tensor.eye(2), 1e-9));
  const x = ml.solveLinearSystem([[2, 1], [1, 3]], [5, 10]);
  approx(x.data[0], 1, 1e-9);
  approx(x.data[1], 3, 1e-9);
  assert.equal(a.argmax(1).join(","), "1,1");
});

test("autograd reverse tape computes gradients", () => {
  const x = ml.Variable.parameter([3], [1]);
  const y = ml.add(ml.squareVar(x), ml.scale(x, 2));
  y.backward();
  approx(y.item(), 15);
  approx(x.grad[0], 8);
  const a = ml.Variable.parameter([1, 2, 3, 4], [2, 2]);
  const b = ml.Variable.parameter([1, 0, 0, 1], [2, 2]);
  const loss = ml.sumAll(ml.mul(ml.matmul(a, b), ml.matmul(a, b)));
  const check = ml.gradientCheck(() => ml.sumAll(ml.squareVar(ml.matmul(a, b))), [a, b]);
  assert.ok(check.passed, JSON.stringify(check));
  assert.ok(loss.item() > 0);
});

test("activations and losses have correct values and grads", () => {
  approx(ml.sigmoidScalar(0), 0.5);
  approx(ml.reluScalar(-2), 0);
  approx(ml.tanhScalar(0), 0);
  approx(ml.geluScalar(0), 0);
  const probs = ml.softmaxRows(ml.Variable.from([[1, 1, 1]]));
  probs.toArray()[0].forEach((p) => approx(p, 1 / 3, 1e-9));
  const logits = ml.Variable.parameter([0, 0, 0, 0], [2, 2]);
  const ce = ml.crossEntropyLoss(logits, [0, 1]);
  approx(ce.item(), Math.log(2), 1e-9);
  ce.backward();
  approx(logits.grad[0], -0.25, 1e-9);
  const pred = ml.Variable.from([[1], [3]]);
  approx(ml.mseLoss(pred, ml.Variable.from([[1], [1]])).item(), 2);
  const bce = ml.binaryCrossEntropyWithLogits(ml.Variable.from([[0], [0]]), ml.Variable.from([[1], [0]]));
  approx(bce.item(), Math.log(2), 1e-9);
});

test("gradient checking passes for dense + layernorm + gelu stack", () => {
  const model = new ml.Sequential([
    new ml.Dense(3, 5, { seed: 3 }),
    new ml.LayerNorm(5),
    new ml.ActivationLayer("gelu"),
    new ml.Dense(5, 2, { seed: 4 }),
  ]);
  const X = [[0.2, -0.5, 1.1], [0.7, 0.3, -0.2]];
  const check = ml.gradientCheck(
    () => ml.crossEntropyLoss(model.forward(ml.Variable.from(X)), [0, 1]),
    model.params(),
    { epsilon: 1e-6, tolerance: 1e-4 },
  );
  assert.ok(check.passed, `maxRel=${check.maxRelativeError}`);
  assert.ok(check.checked > 30);
});

test("conv2d, maxpool, flatten shapes and gradient check", () => {
  const conv = new ml.Conv2D(1, 2, 3, { padding: 1, seed: 5 });
  const pool = new ml.MaxPool2D(2);
  const flat = new ml.Flatten();
  const input = ml.Variable.from([[[[1, 2, 3, 4], [5, 6, 7, 8], [9, 10, 11, 12], [13, 14, 15, 16]]]]);
  const convOut = conv.forward(input);
  assert.deepEqual(convOut.shape, [1, 2, 4, 4]);
  const pooled = pool.forward(convOut);
  assert.deepEqual(pooled.shape, [1, 2, 2, 2]);
  assert.deepEqual(flat.forward(pooled).shape, [1, 8]);
  const small = new ml.Conv2D(1, 1, 2, { seed: 6 });
  const smallInput = ml.Variable.parameter([1, 2, 3, 4], [1, 1, 2, 2], "x");
  const check = ml.gradientCheck(
    () => ml.sumAll(ml.squareVar(small.forward(smallInput))),
    [smallInput, ...small.params()],
    { tolerance: 1e-4 },
  );
  assert.ok(check.passed, `maxRel=${check.maxRelativeError}`);
});

test("embedding and dropout behaviour", () => {
  const emb = new ml.Embedding(10, 4, { seed: 8 });
  const out = emb.forward([[1, 2, 3], [4, 5, 6]]);
  assert.deepEqual(out.shape, [2, 3, 4]);
  ml.sumAll(out).backward();
  assert.ok(emb.weight.grad.some((g) => g !== 0));
  const drop = new ml.Dropout(0.5, { seed: 9 });
  drop.eval();
  const x = ml.Variable.from([[1, 2, 3]]);
  assert.deepEqual(drop.forward(x).toArray(), [[1, 2, 3]]);
  drop.train();
  const dropped = drop.forward(ml.Variable.ones([20, 20]));
  const kept = dropped.data.filter((v) => v > 0).length;
  assert.ok(kept > 100 && kept < 300, `kept=${kept}`);
  dropped.data.forEach((v) => assert.ok(v === 0 || v === 2));
});

test("optimizers decrease a quadratic and schedules behave", () => {
  for (const make of [
    (p) => new ml.SGD(p, { lr: 0.1 }),
    (p) => new ml.Momentum(p, { lr: 0.05 }),
    (p) => new ml.Adam(p, { lr: 0.1 }),
    (p) => new ml.AdamW(p, { lr: 0.1, weightDecay: 0.001 }),
    (p) => new ml.RMSProp(p, { lr: 0.05 }),
    (p) => new ml.AdaGrad(p, { lr: 0.2 }),
  ]) {
    const param = ml.Variable.parameter([3, -2], [2]);
    const optimizer = make([param]);
    for (let step = 0; step < 200; step++) {
      optimizer.zeroGrad();
      ml.sumAll(ml.squareVar(param)).backward();
      optimizer.step();
    }
    assert.ok(Math.abs(param.data[0]) < 0.5, `${optimizer.constructor.name}: ${param.data}`);
    assert.ok(Math.abs(param.data[1]) < 0.5);
  }
  const cosine = ml.cosineAnnealingSchedule(100, 0);
  approx(cosine(0, 0.1), 0.1);
  approx(cosine(100, 0.1), 0, 1e-12);
  const warmup = ml.cosineWithWarmupSchedule(10, 100);
  assert.ok(warmup(0, 0.1) < warmup(9, 0.1));
  const step = ml.stepDecaySchedule(10, 0.5);
  approx(step(25, 0.8), 0.2);
});

test("XOR really learns: loss collapses and accuracy is perfect", () => {
  const { X, y } = ml.xorDataset();
  const model = ml.mlp([2, 16, 2], { seed: 7, hiddenActivation: "tanh" });
  const optimizer = new ml.Adam(model.params(), { lr: 0.05 });
  const { history } = ml.trainModel(model, X, y, {
    optimizer, epochs: 300, batchSize: 4, seed: 1,
  });
  assert.ok(history.loss.at(-1) < history.loss[0] * 0.05, JSON.stringify(history.loss.slice(0, 3)));
  assert.equal(history.accuracy.at(-1), 1);
  assert.deepEqual(ml.predictClasses(model, X), y);
});

test("spiral classification really learns", () => {
  const { X, y } = ml.spiralDataset(80, 3, { seed: 3 });
  const split = ml.trainTestSplit(X, y, { testRatio: 0.25, seed: 4, stratify: true });
  const model = ml.mlp([2, 32, 32, 3], { seed: 5, hiddenActivation: "relu" });
  const optimizer = new ml.Adam(model.params(), { lr: 0.01 });
  const { history } = ml.trainModel(model, split.XTrain, split.yTrain, {
    optimizer,
    epochs: 300,
    batchSize: 32,
    seed: 2,
    validation: { X: split.XTest, y: split.yTest },
  });
  assert.ok(history.loss.at(-1) < history.loss[0] * 0.4);
  assert.ok(history.accuracy.at(-1) > 0.9, `acc=${history.accuracy.at(-1)}`);
  assert.ok(history.valAccuracy.at(-1) > 0.8, `valAcc=${history.valAccuracy.at(-1)}`);
});

test("synthetic classification and regression training loops", () => {
  const syn = ml.syntheticClassification(300, 5, 3, { seed: 9 });
  const model = ml.mlp([5, 24, 3], { seed: 11 });
  const { history } = ml.trainModel(model, syn.X, syn.y, {
    optimizer: new ml.AdamW(model.params(), { lr: 0.01 }),
    epochs: 60,
    batchSize: 32,
    seed: 3,
  });
  assert.ok(history.accuracy.at(-1) > 0.95);
  const reg = ml.sineRegression(120, { seed: 12 });
  const regModel = ml.mlp([1, 32, 32, 1], { seed: 13, hiddenActivation: "tanh" });
  const regRun = ml.trainModel(regModel, reg.X, reg.y, {
    optimizer: new ml.Adam(regModel.params(), { lr: 0.01 }),
    epochs: 200,
    batchSize: 32,
    seed: 4,
    task: "regression",
  });
  assert.ok(regRun.history.loss.at(-1) < regRun.history.loss[0] * 0.1);
});

test("k-means recovers blobs", () => {
  const { X, y } = ml.blobsDataset(50, [[-3, -3], [3, 3], [3, -3]], { seed: 2, std: 0.5 });
  const kmeans = new ml.KMeans(3, { seed: 42 });
  const labels = kmeans.fitPredict(X);
  assert.equal(kmeans.centroids.length, 3);
  assert.ok(kmeans.inertia > 0);
  const mapping = new Map();
  let correct = 0;
  labels.forEach((label, i) => {
    if (!mapping.has(label)) mapping.set(label, y[i]);
    if (mapping.get(label) === y[i]) correct += 1;
  });
  assert.ok(correct / X.length > 0.95, `purity=${correct / X.length}`);
  assert.ok(ml.silhouetteScore(X, labels) > 0.4);
});

test("linear and logistic regression fit synthetic data", () => {
  const reg = ml.syntheticRegression(200, 3, { seed: 5, noise: 0.1 });
  const linear = new ml.LinearRegression().fit(reg.X, reg.y);
  assert.ok(linear.score(reg.X, reg.y) > 0.98);
  linear.coefficients.forEach((coef, j) => approx(coef, reg.coefficients[j], 0.15));
  const gd = new ml.GradientDescentRegressor({ lr: 0.05, epochs: 800 }).fit(reg.X, reg.y);
  assert.ok(gd.history.at(-1) < gd.history[0] * 0.05);
  const cls = ml.syntheticClassification(300, 4, 3, { seed: 6, separation: 2 });
  const logistic = new ml.LogisticRegression({ lr: 0.2, epochs: 400 }).fit(cls.X, cls.y);
  assert.ok(ml.accuracyScore(cls.y, logistic.predict(cls.X)) > 0.95);
  assert.ok(logistic.history.at(-1) < logistic.history[0]);
});

test("decision tree and random forest classify moons", () => {
  const { X, y } = ml.moonsDataset(300, { seed: 8, noise: 0.08 });
  const split = ml.trainTestSplit(X, y, { testRatio: 0.3, seed: 9 });
  const tree = new ml.DecisionTreeClassifier({ maxDepth: 6 }).fit(split.XTrain, split.yTrain);
  assert.ok(ml.accuracyScore(split.yTest, tree.predict(split.XTest)) > 0.85);
  assert.ok(tree.countLeaves() > 2);
  const forest = new ml.RandomForestClassifier({ nEstimators: 25, seed: 10 })
    .fit(split.XTrain, split.yTrain);
  assert.ok(ml.accuracyScore(split.yTest, forest.predict(split.XTest)) > 0.88);
  assert.ok(forest.oobScore > 0.8, `oob=${forest.oobScore}`);
  approx(forest.featureImportances.reduce((a, b) => a + b, 0), 1, 1e-6);
  const regTree = new ml.DecisionTreeRegressor({ maxDepth: 5 });
  const sine = ml.sineRegression(150, { seed: 11 });
  regTree.fit(sine.X, sine.y);
  assert.ok(ml.r2Score(sine.y, regTree.predict(sine.X)) > 0.9);
});

test("PCA finds dominant variance and reconstructs", () => {
  const rng = new ml.Rng(3);
  const X = Array.from({ length: 200 }, () => {
    const t = rng.gaussian(0, 3);
    return [t + rng.gaussian(0, 0.1), 2 * t + rng.gaussian(0, 0.1), rng.gaussian(0, 0.1)];
  });
  const pca = new ml.PCA(2).fit(X);
  assert.ok(pca.explainedVarianceRatio[0] > 0.95, JSON.stringify(pca.explainedVarianceRatio));
  const projected = pca.transform(X);
  assert.equal(projected[0].length, 2);
  assert.ok(pca.reconstructionError(X) < 0.2);
  const eigen = ml.jacobiEigen([[2, 0], [0, 1]]);
  approx(eigen.values[0], 2, 1e-9);
  approx(eigen.values[1], 1, 1e-9);
});

test("metrics: confusion, F1, ROC AUC", () => {
  const yTrue = [0, 0, 1, 1, 1, 0];
  const yPred = [0, 1, 1, 1, 0, 0];
  approx(ml.accuracyScore(yTrue, yPred), 4 / 6);
  const confusion = ml.confusionMatrix(yTrue, yPred);
  assert.deepEqual(confusion.matrix, [[2, 1], [1, 2]]);
  const metrics = ml.precisionRecallF1(yTrue, yPred);
  approx(metrics.f1, 2 / 3, 1e-9);
  approx(ml.rocAuc([0, 0, 1, 1], [0.1, 0.4, 0.35, 0.8]), 0.75, 1e-9);
  approx(ml.rocAuc([0, 1], [0.1, 0.9]), 1);
  assert.ok(ml.logLoss([0, 1], [0.1, 0.9]) < 0.2);
  approx(ml.r2Score([1, 2, 3], [1, 2, 3]), 1);
  assert.equal(ml.topKAccuracy([2], [[0.1, 0.2, 0.7]], 1), 1);
});

test("data utilities: split, batches, scaling, one-hot", () => {
  const { X, y } = ml.syntheticClassification(100, 3, 2, { seed: 1 });
  const split = ml.trainTestSplit(X, y, { testRatio: 0.2, seed: 1, stratify: true });
  assert.equal(split.XTest.length, 20);
  const batches = ml.batchIterator(X, y, { batchSize: 30, seed: 2 });
  assert.equal(batches.reduce((s, b) => s + b.X.length, 0), 100);
  const scaler = new ml.StandardScaler();
  const scaled = scaler.fitTransform(X);
  const stats = ml.datasetStats(scaled);
  stats.mean.forEach((mean) => approx(mean, 0, 1e-9));
  assert.deepEqual(ml.oneHot([0, 2], 3), [[1, 0, 0], [0, 0, 1]]);
  const folds = ml.kFoldIndices(50, 5, 3);
  assert.equal(folds.length, 5);
  folds.forEach((fold) => assert.equal(fold.train.length + fold.test.length, 50));
});

test("model serialization JSON round-trip preserves predictions", () => {
  const model = new ml.Sequential([
    new ml.Conv2D(1, 4, 3, { padding: 1, activation: "relu", seed: 1 }),
    new ml.MaxPool2D(2),
    new ml.Flatten(),
    new ml.Dense(4 * 4 * 4, 8, { activation: "gelu", seed: 2 }),
    new ml.Dropout(0.25),
    new ml.Dense(8, 3, { seed: 3 }),
  ]);
  model.eval();
  const rng = new ml.Rng(5);
  const input = [Array.from({ length: 1 }, () => (
    Array.from({ length: 8 }, () => Array.from({ length: 8 }, () => rng.next()))
  ))];
  const before = model.forward(ml.Variable.from(input)).toArray();
  const json = ml.serializeModel(model, { name: "cnn-test" });
  const restored = ml.modelFromJSON(json);
  restored.eval();
  const after = restored.forward(ml.Variable.from(input)).toArray();
  assert.deepEqual(after, before);
  const parsed = JSON.parse(json);
  assert.equal(parsed.format, "templeos-paw-ml");
  assert.equal(parsed.metadata.name, "cnn-test");
  assert.ok(ml.countParameters(model) > 0);
});

test("knn and naive bayes baselines work", () => {
  const { X, y } = ml.blobsDataset(40, [[-2, 0], [2, 0]], { seed: 4, std: 0.6 });
  const knn = new ml.KNearestNeighbors(5).fit(X, y);
  assert.ok(ml.accuracyScore(y, knn.predict(X)) > 0.95);
  const nb = new ml.GaussianNaiveBayes().fit(X, y);
  assert.ok(ml.accuracyScore(y, nb.predict(X)) > 0.95);
  nb.predictProba(X).forEach((row) => approx(row[0] + row[1], 1, 1e-9));
});
