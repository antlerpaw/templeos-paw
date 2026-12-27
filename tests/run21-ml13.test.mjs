import test from "node:test";
import assert from "node:assert/strict";
import {
  AgglomerativeClustering,
  BayesianGaussianMixture,
  BisectingKMeans,
  CheckpointStore,
  DBSCAN,
  DivisiveClustering,
  FuzzyCMeans,
  GaussianMixture,
  HDBSCANLite,
  KMeans,
  KMedians,
  KMedoids,
  LabelPropagation,
  MODEL_REGISTRY,
  MeanShift,
  MiniBatchKMeans,
  OPTICS,
  PCA,
  SeededRNG,
  SpectralClustering,
  SphericalKMeans,
  StandardScaler,
  adjustedRandIndex,
  bootstrapStability,
  calinskiHarabaszScore,
  checkpointRoundTrip,
  compareAlgorithms,
  consensusClustering,
  createClusterer,
  daviesBouldinScore,
  deserializeCheckpoint,
  diffusionMap,
  eigengapHeuristic,
  estimateBandwidth,
  estimateEps,
  evaluateClustering,
  evaluateKRange,
  gapStatistic,
  homogeneityCompletenessVMeasure,
  jacobiEigen,
  kDistanceGraph,
  linkageComparison,
  makeAnisotropicBlobs,
  makeBlobs,
  makeCheckerboard,
  makeCircles,
  makeDensityClusters,
  makeGaussianMixtureData,
  makeHierarchicalData,
  makeHighDimensionalBlobs,
  makeMoons,
  makeRings,
  makeSpirals,
  makeSwissRollClusters,
  makeTimeSeriesClusters,
  makeUnbalancedBlobs,
  makeVariedVariances,
  normalizedMutualInformation,
  pairwiseDistances,
  predictionStrength,
  purityScore,
  selectGMMByBIC,
  serializeCheckpoint,
  silhouetteScore,
  spectralEmbedding,
  trainTestSplit,
} from "../src/ml13/index.mjs";

const blobs = makeBlobs({ nSamples: 240, centers: 3, clusterStd: 0.55, centerBox: [-6, 6], seed: 7, minSeparation: 4 });

test("seeded RNG is deterministic and snapshot-restorable", () => {
  const a = new SeededRNG(123);
  const b = new SeededRNG(123);
  assert.deepEqual(Array.from({ length: 20 }, () => a.next()), Array.from({ length: 20 }, () => b.next()));
  const snapshot = a.snapshot();
  const expected = Array.from({ length: 5 }, () => a.gaussian());
  const restored = SeededRNG.fromSnapshot(snapshot);
  assert.deepEqual(Array.from({ length: 5 }, () => restored.gaussian()), expected);
  const rng = new SeededRNG("osaka");
  assert.equal(rng.shuffle([1, 2, 3, 4]).length, 4);
  assert.ok(Math.abs(rng.dirichlet([1, 2, 3]).reduce((x, y) => x + y, 0) - 1) < 1e-12);
});

test("generators are seeded and cover shapes", () => {
  assert.deepEqual(makeBlobs({ seed: 5 }).data, makeBlobs({ seed: 5 }).data);
  for (const dataset of [
    makeMoons({ nSamples: 100, seed: 1 }),
    makeCircles({ nSamples: 100, seed: 1 }),
    makeRings({ nSamples: 150, seed: 1 }),
    makeSpirals({ nSamples: 120, seed: 1 }),
    makeCheckerboard({ nSamples: 100, seed: 1 }),
    makeAnisotropicBlobs({ nSamples: 120, seed: 1 }),
    makeVariedVariances({ nSamples: 120, seed: 1 }),
    makeUnbalancedBlobs({ nSamples: 120, seed: 1 }),
    makeSwissRollClusters({ nSamples: 120, seed: 1 }),
    makeTimeSeriesClusters({ nSeries: 60, seed: 1 }),
    makeDensityClusters({ seed: 1 }),
    makeHierarchicalData({ seed: 1 }),
  ]) {
    assert.equal(dataset.data.length, dataset.labels.length);
    assert.ok(dataset.data.every((row) => row.every(Number.isFinite)));
  }
  const high = makeHighDimensionalBlobs({ nSamples: 90, dimension: 18, seed: 2 });
  assert.equal(high.data[0].length, 18);
  const split = trainTestSplit(blobs.data, blobs.labels, { seed: 3 });
  assert.equal(split.trainData.length + split.testData.length, blobs.data.length);
});

test("linalg: scaler, PCA, eigen, distances", () => {
  const scaler = new StandardScaler();
  const scaled = scaler.fitTransform(blobs.data);
  const means = scaled[0].map((_, j) => scaled.reduce((sum, row) => sum + row[j], 0) / scaled.length);
  assert.ok(means.every((value) => Math.abs(value) < 1e-9));
  const pca = new PCA(2).fit(blobs.data);
  assert.equal(pca.transform(blobs.data)[0].length, 2);
  assert.ok(pca.explainedVarianceRatio_[0] >= pca.explainedVarianceRatio_[1]);
  const eigen = jacobiEigen([[2, 0], [0, 1]]);
  assert.ok(Math.abs(eigen.values[0] - 2) < 1e-9);
  const distances = pairwiseDistances([[0, 0], [3, 4]], null, "euclidean");
  assert.equal(distances[0][1], 5);
  assert.equal(pairwiseDistances([[0, 0], [3, 4]], null, "manhattan")[0][1], 7);
});

test("k-means++ recovers blobs, predicts, checkpoints", () => {
  const model = new KMeans({ k: 3, seed: 11, nInit: 4 }).fit(blobs.data);
  assert.ok(adjustedRandIndex(blobs.labels, model.labels_) > 0.9);
  assert.ok(Number.isFinite(model.inertia_) && model.inertia_ > 0);
  assert.equal(model.predict(blobs.data).length, blobs.data.length);
  assert.equal(model.transform(blobs.data)[0].length, 3);
  const { restored } = checkpointRoundTrip(model, MODEL_REGISTRY);
  assert.deepEqual(restored.predict(blobs.data), model.predict(blobs.data));
  const again = new KMeans({ k: 3, seed: 11, nInit: 4 }).fit(blobs.data);
  assert.deepEqual(again.labels_, model.labels_);
});

test("mini-batch, bisecting, medoids, medians, fuzzy, spherical", () => {
  const mini = new MiniBatchKMeans({ k: 3, seed: 4, batchSize: 32, maxIter: 120 }).fit(blobs.data);
  assert.ok(adjustedRandIndex(blobs.labels, mini.labels_) > 0.75);
  const partial = new MiniBatchKMeans({ k: 3, seed: 4 });
  partial.partialFit(blobs.data.slice(0, 60));
  partial.partialFit(blobs.data.slice(60, 140));
  assert.equal(partial.predict(blobs.data).length, blobs.data.length);
  const bisecting = new BisectingKMeans({ k: 3, seed: 4 }).fit(blobs.data);
  assert.ok(adjustedRandIndex(blobs.labels, bisecting.labels_) > 0.85);
  const small = makeBlobs({ nSamples: 90, centers: 3, clusterStd: 0.5, seed: 8, minSeparation: 4 });
  const medoids = new KMedoids({ k: 3, seed: 4 }).fit(small.data);
  assert.ok(adjustedRandIndex(small.labels, medoids.labels_) > 0.85);
  assert.equal(medoids.medoidIndices_.length, 3);
  const medians = new KMedians({ k: 3, seed: 4 }).fit(blobs.data);
  assert.ok(adjustedRandIndex(blobs.labels, medians.labels_) > 0.8);
  const fuzzy = new FuzzyCMeans({ k: 3, seed: 4 }).fit(blobs.data);
  assert.ok(fuzzy.memberships_.every((row) => Math.abs(row.reduce((a, b) => a + b, 0) - 1) < 1e-9));
  assert.ok(adjustedRandIndex(blobs.labels, fuzzy.labels_) > 0.9);
  const spherical = new SphericalKMeans({ k: 3, seed: 4 }).fit(blobs.data);
  assert.equal(new Set(spherical.labels_).size, 3);
});

test("GMM EM all covariance types, BIC/AIC, sampling", () => {
  const generated = makeGaussianMixtureData({ nSamples: 300, seed: 9 });
  for (const covarianceType of ["full", "diag", "spherical", "tied"]) {
    const model = new GaussianMixture({ k: 3, covarianceType, seed: 5, nInit: 1 }).fit(generated.data);
    assert.ok(adjustedRandIndex(generated.labels, model.labels_) > 0.75, covarianceType);
    assert.ok(model.predictProba(generated.data).every((row) => Math.abs(row.reduce((a, b) => a + b, 0) - 1) < 1e-8));
    assert.ok(Number.isFinite(model.bic(generated.data)));
    assert.ok(Number.isFinite(model.aic(generated.data)));
    assert.ok(model.history_.length >= 2);
    const sampled = model.sample(30, 1);
    assert.equal(sampled.data.length, 30);
  }
  const bayesian = new BayesianGaussianMixture({ k: 4, seed: 5, nInit: 1 }).fit(generated.data);
  assert.ok(bayesian.effectiveComponents(0.02) >= 2);
  const selection = selectGMMByBIC(generated.data, { ks: [2, 3], covarianceTypes: ["diag", "spherical"], seed: 5 });
  assert.ok([2, 3].includes(selection.best.k));
  const { restored } = checkpointRoundTrip(new GaussianMixture({ k: 3, seed: 5, nInit: 1 }).fit(generated.data), MODEL_REGISTRY);
  assert.equal(restored.predict(generated.data).length, generated.data.length);
});

test("DBSCAN finds dense clusters and noise, predicts", () => {
  const dataset = makeDensityClusters({ seed: 6, denseCount: 180, sparseCount: 0, noiseCount: 25 });
  const model = new DBSCAN({ eps: 0.45, minSamples: 6 }).fit(dataset.data);
  assert.ok(model.nClusters_ >= 1);
  assert.ok(model.noiseIndices_.length > 0);
  assert.ok(model.coreSampleIndices_.length > 20);
  assert.equal(model.predict([[0, 0], [100, 100]])[1], -1);
  assert.ok(kDistanceGraph(dataset.data, 4).length === dataset.data.length);
  assert.ok(estimateEps(dataset.data, 4, 0.8) > 0);
  const moons = makeMoons({ nSamples: 300, noise: 0.04, seed: 2 });
  const moonModel = new DBSCAN({ eps: 0.22, minSamples: 5 }).fit(moons.data);
  assert.ok(adjustedRandIndex(moons.labels, moonModel.labels_) > 0.7);
});

test("HDBSCAN-lite and OPTICS produce ordering, labels, strengths", () => {
  const dataset = makeBlobs({ nSamples: 240, centers: 3, clusterStd: 0.45, seed: 12, minSeparation: 4 });
  const hdbscan = new HDBSCANLite({ minClusterSize: 15, minSamples: 5 }).fit(dataset.data);
  assert.ok(hdbscan.nClusters_ >= 2);
  assert.ok(adjustedRandIndex(dataset.labels, hdbscan.labels_) > 0.6);
  assert.equal(hdbscan.probabilities_.length, dataset.data.length);
  assert.ok(hdbscan.outlierScores_.every((value) => value >= 0 && value <= 1));
  assert.ok(hdbscan.mstEdges_.length === dataset.data.length - 1);
  const optics = new OPTICS({ minSamples: 6, maxEps: 1.2 }).fit(dataset.data);
  assert.equal(optics.ordering_.length, dataset.data.length);
  assert.equal(new Set(optics.ordering_).size, dataset.data.length);
  assert.ok(new Set(optics.labels_.filter((label) => label >= 0)).size >= 2);
  assert.equal(optics.extractXi(0.05).length, dataset.data.length);
  assert.equal(optics.extractDBSCAN(0.7).length, dataset.data.length);
});

test("mean-shift finds modes with flat and gaussian kernels", () => {
  const dataset = makeBlobs({ nSamples: 180, centers: 3, clusterStd: 0.5, seed: 13, minSeparation: 4 });
  assert.ok(estimateBandwidth(dataset.data, 0.3) > 0);
  for (const kernel of ["gaussian", "flat", "epanechnikov"]) {
    const model = new MeanShift({ bandwidth: 1.4, kernel, binSeeding: true }).fit(dataset.data);
    assert.ok(model.nClusters_ >= 2 && model.nClusters_ <= 6, kernel);
    assert.equal(model.predict(dataset.data).length, dataset.data.length);
  }
});

test("hierarchical linkages, dendrogram cut, divisive DIANA", () => {
  const dataset = makeHierarchicalData({ nSamples: 180, seed: 14 });
  for (const linkage of ["single", "complete", "average", "weighted", "ward", "centroid", "median"]) {
    const model = new AgglomerativeClustering({ k: 3, linkage }).fit(dataset.data);
    assert.equal(new Set(model.labels_).size, 3, linkage);
    assert.equal(model.linkageMatrix().length, dataset.data.length - 3);
    assert.equal(model.cutTree({ k: 6 }).length, dataset.data.length);
    assert.ok(Number.isFinite(model.copheneticCorrelation(dataset.data)));
  }
  const ward = new AgglomerativeClustering({ k: 3, linkage: "ward" }).fit(dataset.data);
  assert.ok(adjustedRandIndex(dataset.parentLabels, ward.labels_) > 0.8);
  assert.ok(ward.dendrogram().children.length >= 2);
  assert.equal(ward.inconsistencyCoefficients().length, ward.merges_.length);
  const threshold = new AgglomerativeClustering({ linkage: "average", distanceThreshold: 1.2 }).fit(dataset.data);
  assert.ok(threshold.nClusters_ >= 3);
  for (const method of ["bisecting-kmeans", "diana"]) {
    const divisive = new DivisiveClustering({ k: 3, method, seed: 3 }).fit(dataset.data);
    assert.equal(new Set(divisive.labels_).size, 3, method);
  }
  assert.equal(linkageComparison(dataset.data.slice(0, 60), { k: 3 }).length, 7);
});

test("spectral clustering on moons/circles, embedding, label propagation", () => {
  const moons = makeMoons({ nSamples: 220, noise: 0.05, seed: 15 });
  const spectral = new SpectralClustering({ k: 2, affinity: "nearest_neighbors", nNeighbors: 10, seed: 5 }).fit(moons.data);
  assert.ok(adjustedRandIndex(moons.labels, spectral.labels_) > 0.75);
  assert.equal(spectral.embedding_.length, moons.data.length);
  assert.ok(Number.isFinite(spectral.normalizedCut_));
  const circles = makeCircles({ nSamples: 220, noise: 0.04, seed: 16 });
  const circleModel = new SpectralClustering({ k: 2, affinity: "nearest_neighbors", nNeighbors: 10, seed: 5 }).fit(circles.data);
  assert.ok(adjustedRandIndex(circles.labels, circleModel.labels_) > 0.7);
  const embedding = spectralEmbedding(blobs.data, { nComponents: 3, affinity: "rbf", gamma: 0.05 });
  assert.equal(embedding.embedding[0].length, 3);
  assert.ok(eigengapHeuristic(embedding.allEigenvalues, 6).suggestedK >= 1);
  assert.equal(diffusionMap(blobs.data.slice(0, 60), { nComponents: 2 }).embedding.length, 60);
  const partial = blobs.labels.map((label, index) => (index % 12 === 0 ? label : -1));
  const propagated = new LabelPropagation({ nNeighbors: 8 }).fit(blobs.data, partial);
  assert.ok(adjustedRandIndex(blobs.labels, propagated.labels_) > 0.8);
  for (const assignLabels of ["kmeans", "discretize", "cluster_qr"]) {
    const model = new SpectralClustering({ k: 3, affinity: "rbf", gamma: 0.05, assignLabels, seed: 5 }).fit(blobs.data);
    assert.equal(new Set(model.labels_).size, 3, assignLabels);
  }
});

test("validation metrics: silhouette / Davies-Bouldin / Calinski / external", () => {
  const model = new KMeans({ k: 3, seed: 11 }).fit(blobs.data);
  assert.ok(silhouetteScore(blobs.data, model.labels_) > 0.35);
  assert.ok(daviesBouldinScore(blobs.data, model.labels_) < 1.2);
  assert.ok(calinskiHarabaszScore(blobs.data, model.labels_) > 100);
  const evaluation = evaluateClustering(blobs.data, model.labels_, blobs.labels);
  assert.ok(evaluation.adjustedRandIndex > 0.9);
  assert.ok(evaluation.dunn > 0);
  assert.ok(normalizedMutualInformation(blobs.labels, blobs.labels) > 0.999);
  assert.equal(purityScore(blobs.labels, blobs.labels), 1);
  const hcv = homogeneityCompletenessVMeasure(blobs.labels, model.labels_);
  assert.ok(hcv.vMeasure > 0.9);
  assert.equal(adjustedRandIndex([0, 0, 1, 1], [1, 1, 0, 0]), 1);
});

test("model selection: elbow, gap, consensus, stability, prediction strength", () => {
  const range = evaluateKRange(blobs.data, { minK: 2, maxK: 6, seed: 11 });
  assert.equal(range.results.length, 5);
  assert.ok(range.elbow.k >= 2 && range.elbow.k <= 6);
  assert.ok(range.bySilhouette.k >= 2);
  const gap = gapStatistic(blobs.data.slice(0, 150), { ks: [1, 2, 3, 4], references: 4, seed: 11 });
  assert.ok(gap.suggestedK >= 1 && gap.suggestedK <= 4);
  assert.ok(gap.results.every((result) => Number.isFinite(result.gap)));
  const consensus = consensusClustering(blobs.data.slice(0, 150), { k: 3, runs: 10, seed: 11 });
  assert.equal(consensus.labels.length, 150);
  assert.ok(consensus.ambiguity >= 0 && consensus.ambiguity <= 1);
  assert.ok(consensus.pac >= 0 && consensus.pac <= 1);
  const stability = bootstrapStability(blobs.data, { k: 3, runs: 6, seed: 11 });
  assert.ok(stability.mean > 0.7);
  const strength = predictionStrength(blobs.data, { ks: [2, 3, 4], seed: 11 });
  assert.ok(strength.results.every((result) => result.predictionStrength >= 0 && result.predictionStrength <= 1));
  const compared = compareAlgorithms(blobs.data.slice(0, 150), { k: 3, seed: 11 });
  assert.ok(compared.length >= 6);
});

test("checkpoint store, checksum tamper detection, factory", () => {
  const store = new CheckpointStore({ maxCheckpoints: 3 });
  const model = new KMeans({ k: 3, seed: 11 }).fit(blobs.data);
  const id = store.save(model, "kmeans-a", { note: "test" });
  assert.equal(store.list().length, 1);
  assert.deepEqual(store.load(id, MODEL_REGISTRY).predict(blobs.data), model.predict(blobs.data));
  const serialized = serializeCheckpoint(model);
  const tampered = serialized.replace("KMeans", "KMeanx");
  assert.throws(() => deserializeCheckpoint(tampered, MODEL_REGISTRY), /checksum/);
  const exported = store.exportAll();
  const imported = new CheckpointStore();
  imported.importAll(exported);
  assert.equal(imported.list().length, 1);
  assert.ok(createClusterer("hdbscan", { minClusterSize: 5 }) instanceof HDBSCANLite);
  assert.ok(createClusterer("gmm", { k: 2 }) instanceof GaussianMixture);
  assert.throws(() => createClusterer("nope"), /unknown clusterer/);
});

test("invalid inputs fail loudly", () => {
  assert.throws(() => new KMeans({ k: 0 }).fit(blobs.data), /k must/);
  assert.throws(() => new DBSCAN({ eps: 0 }), /eps/);
  assert.throws(() => silhouetteScore(blobs.data, new Array(blobs.data.length).fill(0)), /at least two/);
  assert.throws(() => new AgglomerativeClustering({ linkage: "ward", metric: "manhattan" }), /ward/);
});
