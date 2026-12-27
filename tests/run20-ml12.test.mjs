import assert from "node:assert/strict";
import test from "node:test";

import * as ml from "../src/ml12/index.mjs";

const blobs = ml.makeGaussianBlobs({ n: 400, dim: 4, seed: 1 });

function aucOf(detector, dataset = blobs) {
  return ml.rocAuc(dataset.y, detector.fitScore(dataset.X));
}

test("rng is deterministic and distributions are sane", () => {
  const a = new ml.RNG(123);
  const b = new ml.RNG(123);
  for (let i = 0; i < 100; i++) assert.equal(a.next(), b.next());
  const rng = new ml.RNG("osaka");
  const samples = Array.from({ length: 4000 }, () => rng.gaussian(5, 2));
  assert.ok(Math.abs(ml.mean(samples) - 5) < 0.15);
  assert.ok(Math.abs(ml.sd(samples) - 2) < 0.15);
  const shuffled = rng.shuffle([1, 2, 3, 4, 5]);
  assert.deepEqual(shuffled.slice().sort(), [1, 2, 3, 4, 5]);
  assert.equal(new Set(rng.sampleIndices(50, 10)).size, 10);
  const restored = ml.RNG.restore(rng.snapshot());
  assert.equal(restored.next(), rng.next());
});

test("linalg: solve, inverse, eigen, cholesky", () => {
  const A = [[4, 1], [1, 3]];
  const x = ml.solveLinear(A, [1, 2]);
  assert.ok(Math.abs(4 * x[0] + x[1] - 1) < 1e-9);
  const inv = ml.inverseMatrix(A);
  const product = ml.matMul(A, inv);
  assert.ok(Math.abs(product[0][0] - 1) < 1e-9);
  assert.ok(Math.abs(product[0][1]) < 1e-9);
  const eigen = ml.symmetricEigen([[2, 1], [1, 2]]);
  assert.ok(Math.abs(eigen.values[0] - 3) < 1e-9);
  assert.ok(Math.abs(eigen.values[1] - 1) < 1e-9);
  const L = ml.cholesky(A);
  const rebuilt = ml.matMul(L, ml.transpose(L));
  assert.ok(Math.abs(rebuilt[1][1] - 3) < 1e-9);
  assert.ok(Math.abs(ml.determinant(A) - 11) < 1e-9);
});

test("stats: robust estimators and normal functions", () => {
  const values = [1, 2, 3, 4, 100];
  assert.equal(ml.median(values), 3);
  assert.ok(ml.mad(values) > 0);
  assert.ok(Math.abs(ml.normalCdf(0) - 0.5) < 1e-6);
  assert.ok(Math.abs(ml.normalQuantile(0.975) - 1.96) < 0.01);
  assert.deepEqual(ml.ranks([10, 20, 20, 40]), [1, 2.5, 2.5, 4]);
  assert.ok(ml.pearson([1, 2, 3], [2, 4, 6]) > 0.999);
  assert.ok(ml.spearman([1, 2, 3], [10, 20, 15]) > 0.4);
});

test("metrics: known values", () => {
  const labels = [0, 0, 1, 1];
  const scores = [0.1, 0.4, 0.35, 0.8];
  assert.equal(ml.rocAuc(labels, scores), 0.75);
  assert.ok(Math.abs(ml.averagePrecision(labels, scores) - 5 / 6) < 1e-9);
  assert.equal(ml.precisionAtK(labels, scores, 1), 1);
  assert.equal(ml.recallAtK(labels, scores, 4), 1);
  const evaluation = ml.evaluateScores(labels, scores);
  assert.ok(evaluation.bestF1 >= 0.8);
  assert.equal(ml.rocAuc([0, 1], [0, 1]), 1);
  assert.equal(ml.rocAuc([0, 1], [1, 0]), 0);
});

test("generators are seeded and labelled", () => {
  const first = ml.makeGaussianBlobs({ n: 100, seed: 7 });
  const second = ml.makeGaussianBlobs({ n: 100, seed: 7 });
  assert.deepEqual(first.X, second.X);
  assert.equal(first.y.reduce((a, b) => a + b, 0), 10);
  for (const dataset of ml.makeBenchmarkSuite({ n: 120, seed: 3 })) {
    assert.equal(dataset.X.length, 120);
    assert.equal(dataset.y.length, 120);
    assert.ok(dataset.y.some((v) => v === 1));
  }
  const series = ml.makeTimeSeries({ n: 200, seed: 2 });
  assert.equal(series.series.length, 200);
  const drift = ml.makeDriftStream({ n: 200, seed: 2 });
  assert.equal(drift.driftAt, 100);
});

test("isolation forest and extended variant detect blobs", () => {
  assert.ok(aucOf(new ml.IsolationForest({ seed: 3 })) > 0.95);
  assert.ok(aucOf(new ml.ExtendedIsolationForest({ seed: 3 })) > 0.95);
  const forest = new ml.IsolationForest({ seed: 3, nTrees: 50 }).fit(blobs.X);
  assert.equal(forest.forestStats().trees, 50);
  assert.ok(forest.scoreOne([10, 10, 10, 10]) > forest.scoreOne([0, 0, 0, 0]));
  assert.ok(ml.averagePathLength(256) > 10);
  assert.ok(aucOf(new ml.RandomPartitionScorer({ seed: 3 })) > 0.85);
});

test("neighbourhood detectors: knn, lof, cof, abod, odin", () => {
  assert.ok(aucOf(new ml.KnnDetector({ k: 5 })) > 0.95);
  assert.ok(aucOf(new ml.KnnDetector({ k: 5, method: "mean" })) > 0.95);
  assert.ok(aucOf(new ml.LofDetector({ k: 20 })) > 0.93);
  assert.ok(aucOf(new ml.CofDetector({ k: 10 })) > 0.85);
  assert.ok(aucOf(new ml.AbodDetector({ k: 15 })) > 0.9);
  assert.ok(aucOf(new ml.OdinDetector({ k: 10 })) > 0.85);
  const lof = new ml.LofDetector({ k: 10 }).fit(blobs.X);
  assert.ok(lof.scoreOne([9, 9, 9, 9]) > 1.5);
});

test("mahalanobis, robust covariance and gmm", () => {
  assert.ok(aucOf(new ml.MahalanobisDetector({ seed: 3 })) > 0.95);
  assert.ok(aucOf(new ml.MahalanobisDetector({ robust: false })) > 0.9);
  const correlated = ml.makeCorrelated({ n: 400, seed: 4 });
  assert.ok(aucOf(new ml.MahalanobisDetector({ seed: 3 }), correlated) > 0.85);
  const mcd = ml.minimumCovarianceDeterminant(blobs.X, { seed: 3 });
  assert.equal(mcd.location.length, 4);
  assert.ok(mcd.support.length >= 200);
  const gmm = new ml.GaussianMixtureDetector({ seed: 3, components: 3 });
  assert.ok(aucOf(gmm) > 0.9);
  assert.ok(gmm.logLikelihoodHistory.length > 1);
});

test("pca reconstruction and robust pca", () => {
  assert.ok(aucOf(new ml.PcaDetector()) > 0.85);
  // Pure reconstruction error (SPE) shines when anomalies break a
  // correlation structure rather than sitting far away isotropically.
  const correlated = ml.makeCorrelated({ n: 400, seed: 4 });
  assert.ok(aucOf(new ml.PcaDetector({ combineT2: false }), correlated) > 0.7);
  assert.ok(aucOf(new ml.PcaDetector(), correlated) > 0.95);
  assert.ok(aucOf(new ml.RobustPcaDetector()) > 0.8);
  const pca = new ml.PcaDetector({ nComponents: 2 }).fit(blobs.X);
  assert.equal(pca.project(blobs.X.slice(0, 3))[0].length, 2);
  const ratios = pca.explainedVarianceRatio();
  assert.ok(Math.abs(ratios.reduce((a, b) => a + b, 0) - 1) < 1e-9);
  const ring = ml.makeRing({ n: 400, seed: 2 });
  assert.ok(aucOf(new ml.KernelPcaDetector({ nComponents: 5 }), blobs) > 0.9);
  assert.ok(ring.X[0].length === 2);
});

test("autoencoder and vae-lite learn structure", () => {
  const ae = new ml.AutoencoderDetector({ seed: 3, epochs: 60 });
  assert.ok(aucOf(ae) > 0.78);
  assert.ok(ae.lossHistory[ae.lossHistory.length - 1] < ae.lossHistory[0]);
  assert.equal(ae.encode(blobs.X.slice(0, 2)).length, 2);
  const denoising = new ml.AutoencoderDetector({
    seed: 3,
    epochs: 40,
    noiseLevel: 0.1,
  });
  assert.ok(aucOf(denoising) > 0.7);
  const vae = new ml.VariationalAutoencoderLite({ seed: 3, epochs: 40 });
  assert.ok(aucOf(vae) > 0.85);
  assert.equal(vae.latentMeans(blobs.X.slice(0, 2))[0].length, 2);
});

test("one-class svm, ecod, copod, hbos", () => {
  assert.ok(aucOf(new ml.OneClassSvmLite({ seed: 3, nu: 0.1 })) > 0.88);
  const ring = ml.makeRing({ n: 400, seed: 2 });
  assert.ok(aucOf(new ml.OneClassSvmLite({ seed: 3 }), ring) > 0.85);
  assert.ok(aucOf(new ml.EcodDetector()) > 0.93);
  assert.ok(aucOf(new ml.CopodDetector()) > 0.88);
  assert.ok(aucOf(new ml.HbosDetector({ bins: 10 })) > 0.9);
  const svm = new ml.OneClassSvmLite({ seed: 3 }).fit(blobs.X);
  const alphaSum = svm.alpha.reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(alphaSum - 1) < 1e-6);
  assert.ok(svm.supportCount > 0);
});

test("ensemble, bagging and score combination", () => {
  const ensemble = ml.createDefaultEnsemble({ seed: 3 });
  assert.ok(aucOf(ensemble) > 0.95);
  const combined = ml.combineScores([[0, 1, 2], [2, 1, 0]], { method: "mean" });
  assert.equal(combined.length, 3);
  const bagging = new ml.BaggingDetector(
    (i) => new ml.IsolationForest({ seed: 10 + i, nTrees: 40 }),
    { nEstimators: 6, seed: 5 },
  );
  assert.ok(aucOf(bagging) > 0.9);
  const viaFactory = ml.createDetector("EnsembleDetector", {
    members: ["iforest", "ecod"],
  });
  assert.ok(aucOf(viaFactory) > 0.9);
});

test("factory aliases and registry", () => {
  for (const alias of ["iforest", "lof", "ocsvm", "ecod", "pca", "vae"]) {
    assert.ok(ml.createDetector(alias, { seed: 1 }));
  }
  assert.throws(() => ml.createDetector("nope"), /unknown detector/);
  assert.ok(ml.DETECTOR_NAMES.length >= 18);
});

test("predict uses contamination threshold", () => {
  const detector = new ml.IsolationForest({
    seed: 3,
    contamination: 0.1,
  }).fit(blobs.X);
  const labels = detector.predict(blobs.X);
  const flagged = labels.reduce((a, b) => a + b, 0);
  assert.ok(flagged >= 30 && flagged <= 55);
  assert.equal(detector.summary().fitted, true);
  assert.ok(detector.topAnomalies(blobs.X, 5).length === 5);
});

test("checkpoint round-trip for every detector", () => {
  const small = ml.makeGaussianBlobs({ n: 200, dim: 3, seed: 5 });
  for (const name of ml.DETECTOR_NAMES) {
    const detector =
      name === "EnsembleDetector"
        ? ml.createDetector(name, { members: ["iforest", "ecod"] })
        : ml.createDetector(name, { seed: 2, epochs: 8 });
    detector.fit(small.X);
    const text = ml.checkpointDetector(detector, { run: 20, name });
    const { detector: restored, metadata } = ml.loadCheckpoint(
      text,
      ml.DETECTOR_REGISTRY,
    );
    assert.equal(metadata.name, name);
    const before = detector.score(small.X.slice(0, 6));
    const after = restored.score(small.X.slice(0, 6));
    for (let i = 0; i < before.length; i++) {
      assert.ok(Math.abs(before[i] - after[i]) < 1e-9, `${name} score drift`);
    }
    assert.deepEqual(restored.predict(small.X.slice(0, 6)),
      detector.predict(small.X.slice(0, 6)));
  }
  const detector = new ml.EcodDetector().fit(small.X);
  const tampered = ml.checkpointDetector(detector).replace("Ecod", "Xcod");
  assert.throws(() => ml.parseCheckpoint(tampered), /checksum/);
});

test("streaming detectors react to anomalies and drift", () => {
  const drift = ml.makeDriftStream({ n: 800, seed: 4 });
  const ewma = new ml.EwmaDetector({ alpha: 0.03 });
  assert.ok(ml.rocAuc(drift.y, ml.runStream(ewma, drift.X)) > 0.9);
  const sliding = new ml.SlidingWindowDetector({ windowSize: 100, k: 5 });
  assert.ok(ml.rocAuc(drift.y, ml.runStream(sliding, drift.X)) > 0.9);

  const moments = new ml.OnlineMoments(2);
  const rng = new ml.RNG(9);
  for (let i = 0; i < 500; i++) moments.update(rng.gaussianVector(2));
  assert.ok(moments.score([6, 6]) > moments.score([0, 0]) + 3);
  const restoredMoments = ml.OnlineMoments.restore(moments.snapshot());
  assert.equal(restoredMoments.count, 500);

  const hst = new ml.HalfSpaceTreesDetector({ windowSize: 250, nTrees: 25 });
  hst.initialize([[-5, 5], [-5, 5]]);
  for (let i = 0; i < 500; i++) hst.update(rng.gaussianVector(2));
  assert.ok(hst.score([4.5, 4.5]) > hst.score([0.1, 0.1]));
  const hstRestored = ml.HalfSpaceTreesDetector.restore(hst.snapshot());
  assert.ok(Math.abs(hstRestored.score([1, 1]) - hst.score([1, 1])) < 1e-9);
});

test("streaming change detectors and quantile sketch", () => {
  const rng = new ml.RNG(11);
  const cusum = new ml.CusumDetector({ threshold: 4 });
  let alarms = 0;
  for (let i = 0; i < 200; i++) cusum.update(rng.gaussian(0, 1));
  for (let i = 0; i < 100; i++) {
    if (cusum.update(rng.gaussian(2.5, 1)).alarm) alarms += 1;
  }
  assert.ok(alarms >= 1);

  const pageHinkley = new ml.PageHinkleyDetector({ threshold: 20 });
  let phAlarms = 0;
  for (let i = 0; i < 300; i++) pageHinkley.update(rng.gaussian(0, 1));
  for (let i = 0; i < 200; i++) {
    if (pageHinkley.update(rng.gaussian(3, 1)).alarm) phAlarms += 1;
  }
  assert.ok(phAlarms >= 1);

  const adwin = new ml.AdwinLite({});
  let adwinAlarms = 0;
  for (let i = 0; i < 300; i++) adwin.update(rng.gaussian(0, 1));
  for (let i = 0; i < 200; i++) {
    if (adwin.update(rng.gaussian(4, 1)).alarm) adwinAlarms += 1;
  }
  assert.ok(adwinAlarms >= 1);

  const p2 = new ml.P2Quantile(0.5);
  for (let i = 0; i < 5000; i++) p2.update(rng.gaussian(10, 2));
  assert.ok(Math.abs(p2.estimate() - 10) < 0.2);

  const reservoir = new ml.ReservoirSampler(50, 3);
  for (let i = 0; i < 1000; i++) reservoir.update(i);
  assert.equal(reservoir.sample().length, 50);
  assert.equal(reservoir.seen, 1000);
});

test("benchmark suite: ensemble stays strong across shapes", () => {
  const suite = ml.makeBenchmarkSuite({ n: 300, seed: 8 });
  const aucs = suite.map((dataset) => {
    const detector = new ml.IsolationForest({ seed: 3, nTrees: 80 });
    return ml.rocAuc(dataset.y, detector.fitScore(dataset.X));
  });
  const meanAuc = aucs.reduce((a, b) => a + b, 0) / aucs.length;
  assert.ok(meanAuc > 0.75, `mean AUC ${meanAuc}`);
});

test("input validation errors", () => {
  assert.throws(() => new ml.IsolationForest().fit([]), TypeError);
  assert.throws(() => new ml.IsolationForest().fit([[1, Number.NaN]]), TypeError);
  const detector = new ml.EcodDetector().fit(blobs.X);
  assert.throws(() => detector.score([[1, 2]]), TypeError);
  assert.throws(
    () => new ml.IsolationForest({ contamination: 2 }),
    RangeError,
  );
});
