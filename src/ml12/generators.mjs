// Seeded synthetic anomaly datasets for benchmarking detectors.
import { cholesky } from "./linalg.mjs";
import { makeRng } from "./rng.mjs";

function finalize(X, labels, rng, shuffle = true) {
  const order = X.map((_, i) => i);
  const indices = shuffle ? rng.shuffle(order) : order;
  return {
    X: indices.map((i) => X[i]),
    y: indices.map((i) => labels[i]),
  };
}

function counts(n, contamination) {
  const anomalies = Math.max(1, Math.round(n * contamination));
  return { anomalies, normals: n - anomalies };
}

export function makeGaussianBlobs(options = {}) {
  const n = options.n ?? 500;
  const dim = options.dim ?? 4;
  const contamination = options.contamination ?? 0.1;
  const clusterSd = options.clusterSd ?? 1;
  const anomalyScale = options.anomalyScale ?? 4;
  const rng = makeRng(options.seed ?? 42);
  const { normals, anomalies } = counts(n, contamination);
  const X = [];
  const y = [];
  for (let i = 0; i < normals; i++) {
    X.push(rng.gaussianVector(dim, 0, clusterSd));
    y.push(0);
  }
  for (let i = 0; i < anomalies; i++) {
    const direction = rng.randomDirection(dim);
    const radius = anomalyScale * (0.8 + rng.next() * 0.6);
    X.push(direction.map((v) => v * radius + rng.gaussian(0, 0.3)));
    y.push(1);
  }
  return { ...finalize(X, y, rng, options.shuffle ?? true), name: "gaussian-blobs" };
}

export function makeMultiCluster(options = {}) {
  const n = options.n ?? 600;
  const dim = options.dim ?? 4;
  const contamination = options.contamination ?? 0.08;
  const clusters = options.clusters ?? 3;
  const rng = makeRng(options.seed ?? 42);
  const { normals, anomalies } = counts(n, contamination);
  const centers = Array.from({ length: clusters }, () =>
    rng.gaussianVector(dim, 0, 4),
  );
  const sds = Array.from({ length: clusters }, () => rng.range(0.4, 1.1));
  const X = [];
  const y = [];
  for (let i = 0; i < normals; i++) {
    const cluster = rng.int(0, clusters);
    X.push(rng.gaussianVector(dim, centers[cluster], sds[cluster]));
    y.push(0);
  }
  for (let i = 0; i < anomalies; i++) {
    // Local anomalies: between clusters or in a sparse shell around one.
    if (rng.boolean(0.5) && clusters >= 2) {
      const a = centers[rng.int(0, clusters)];
      const b = centers[rng.int(0, clusters)];
      const t = rng.range(0.35, 0.65);
      X.push(a.map((v, j) => v * (1 - t) + b[j] * t + rng.gaussian(0, 0.2)));
    } else {
      const cluster = rng.int(0, clusters);
      const direction = rng.randomDirection(dim);
      X.push(
        centers[cluster].map(
          (v, j) => v + direction[j] * rng.range(2.5, 4) * sds[cluster],
        ),
      );
    }
    y.push(1);
  }
  return { ...finalize(X, y, rng, options.shuffle ?? true), name: "multi-cluster", centers };
}

export function makeCorrelated(options = {}) {
  const n = options.n ?? 500;
  const dim = options.dim ?? 5;
  const contamination = options.contamination ?? 0.1;
  const correlation = options.correlation ?? 0.85;
  const rng = makeRng(options.seed ?? 42);
  const { normals, anomalies } = counts(n, contamination);
  const covariance = Array.from({ length: dim }, (_, i) =>
    Array.from({ length: dim }, (_, j) =>
      i === j ? 1 : Math.pow(correlation, Math.abs(i - j)),
    ),
  );
  const L = cholesky(covariance);
  const sampleCorrelated = () => {
    const z = rng.gaussianVector(dim);
    return L.map((row) => row.reduce((acc, v, j) => acc + v * z[j], 0));
  };
  const X = [];
  const y = [];
  for (let i = 0; i < normals; i++) {
    X.push(sampleCorrelated());
    y.push(0);
  }
  for (let i = 0; i < anomalies; i++) {
    // Break the correlation structure while keeping marginals plausible.
    const point = sampleCorrelated();
    const feature = rng.int(0, dim);
    point[feature] += rng.sign() * rng.range(2.5, 4.5);
    X.push(point);
    y.push(1);
  }
  return { ...finalize(X, y, rng, options.shuffle ?? true), name: "correlated" };
}

export function makeSubspaceAnomalies(options = {}) {
  const n = options.n ?? 500;
  const dim = options.dim ?? 10;
  const relevantDims = options.relevantDims ?? 2;
  const contamination = options.contamination ?? 0.1;
  const rng = makeRng(options.seed ?? 42);
  const { normals, anomalies } = counts(n, contamination);
  const X = [];
  const y = [];
  for (let i = 0; i < normals; i++) {
    const row = rng.gaussianVector(dim, 0, 3);
    for (let j = 0; j < relevantDims; j++) row[j] = rng.gaussian(0, 0.5);
    X.push(row);
    y.push(0);
  }
  for (let i = 0; i < anomalies; i++) {
    const row = rng.gaussianVector(dim, 0, 3);
    for (let j = 0; j < relevantDims; j++) {
      row[j] = rng.sign() * rng.range(2, 3.5);
    }
    X.push(row);
    y.push(1);
  }
  return { ...finalize(X, y, rng, options.shuffle ?? true), name: "subspace" };
}

export function makeRing(options = {}) {
  const n = options.n ?? 500;
  const contamination = options.contamination ?? 0.1;
  const radius = options.radius ?? 5;
  const rng = makeRng(options.seed ?? 42);
  const { normals, anomalies } = counts(n, contamination);
  const X = [];
  const y = [];
  for (let i = 0; i < normals; i++) {
    const angle = rng.range(0, 2 * Math.PI);
    const r = radius + rng.gaussian(0, 0.35);
    X.push([r * Math.cos(angle), r * Math.sin(angle)]);
    y.push(0);
  }
  for (let i = 0; i < anomalies; i++) {
    if (rng.boolean(0.5)) {
      X.push(rng.gaussianVector(2, 0, 0.6));
    } else {
      const angle = rng.range(0, 2 * Math.PI);
      const r = radius * rng.range(1.7, 2.3);
      X.push([r * Math.cos(angle), r * Math.sin(angle)]);
    }
    y.push(1);
  }
  return { ...finalize(X, y, rng, options.shuffle ?? true), name: "ring" };
}

export function makeMoons(options = {}) {
  const n = options.n ?? 500;
  const contamination = options.contamination ?? 0.08;
  const noise = options.noise ?? 0.12;
  const rng = makeRng(options.seed ?? 42);
  const { normals, anomalies } = counts(n, contamination);
  const X = [];
  const y = [];
  for (let i = 0; i < normals; i++) {
    const angle = rng.range(0, Math.PI);
    if (rng.boolean(0.5)) {
      X.push([
        Math.cos(angle) * 3 + rng.gaussian(0, noise),
        Math.sin(angle) * 3 + rng.gaussian(0, noise),
      ]);
    } else {
      X.push([
        3 - Math.cos(angle) * 3 + rng.gaussian(0, noise),
        1.5 - Math.sin(angle) * 3 + rng.gaussian(0, noise),
      ]);
    }
    y.push(0);
  }
  for (let i = 0; i < anomalies; i++) {
    X.push([rng.range(-4, 7), rng.range(-4, 6)]);
    y.push(1);
  }
  return { ...finalize(X, y, rng, options.shuffle ?? true), name: "moons" };
}

export function makeHeavyTail(options = {}) {
  const n = options.n ?? 500;
  const dim = options.dim ?? 3;
  const contamination = options.contamination ?? 0.05;
  const rng = makeRng(options.seed ?? 42);
  const { normals, anomalies } = counts(n, contamination);
  const X = [];
  const y = [];
  for (let i = 0; i < normals; i++) {
    X.push(Array.from({ length: dim }, () => rng.studentT(5)));
    y.push(0);
  }
  for (let i = 0; i < anomalies; i++) {
    X.push(
      Array.from({ length: dim }, () => rng.sign() * rng.range(6, 12)),
    );
    y.push(1);
  }
  return { ...finalize(X, y, rng, options.shuffle ?? true), name: "heavy-tail" };
}

export function makeUniformBackground(options = {}) {
  const n = options.n ?? 500;
  const dim = options.dim ?? 3;
  const contamination = options.contamination ?? 0.1;
  const rng = makeRng(options.seed ?? 42);
  const { normals, anomalies } = counts(n, contamination);
  const X = [];
  const y = [];
  for (let i = 0; i < normals; i++) {
    X.push(rng.gaussianVector(dim, 0, 0.7));
    y.push(0);
  }
  for (let i = 0; i < anomalies; i++) {
    X.push(rng.uniformVector(dim, -6, 6));
    y.push(1);
  }
  return { ...finalize(X, y, rng, options.shuffle ?? true), name: "uniform-background" };
}

export function makeTimeSeries(options = {}) {
  const n = options.n ?? 600;
  const contamination = options.contamination ?? 0.04;
  const period = options.period ?? 50;
  const rng = makeRng(options.seed ?? 42);
  const anomalyCount = Math.max(1, Math.round(n * contamination));
  const anomalyIndices = new Set(rng.sampleIndices(n, anomalyCount, false));
  const X = [];
  const y = [];
  const series = [];
  let level = 0;
  for (let t = 0; t < n; t++) {
    level += rng.gaussian(0, 0.02);
    const seasonal = Math.sin((2 * Math.PI * t) / period) * 2;
    let value = level + seasonal + rng.gaussian(0, 0.35);
    const isAnomaly = anomalyIndices.has(t);
    if (isAnomaly) {
      value += rng.sign() * rng.range(3.5, 6);
    }
    series.push(value);
    const previous = t > 0 ? series[t - 1] : value;
    X.push([value, value - previous, Math.sin((2 * Math.PI * t) / period)]);
    y.push(isAnomaly ? 1 : 0);
  }
  return { X, y, series, name: "time-series" };
}

export function makeDriftStream(options = {}) {
  const n = options.n ?? 800;
  const dim = options.dim ?? 3;
  const driftAt = options.driftAt ?? Math.floor(n / 2);
  const driftSize = options.driftSize ?? 2.5;
  const contamination = options.contamination ?? 0.03;
  const rng = makeRng(options.seed ?? 42);
  const X = [];
  const y = [];
  for (let t = 0; t < n; t++) {
    const center = new Array(dim).fill(t >= driftAt ? driftSize : 0);
    const isAnomaly = rng.boolean(contamination);
    const point = rng.gaussianVector(dim, center, 0.8);
    if (isAnomaly) {
      for (let j = 0; j < dim; j++) point[j] += rng.sign() * rng.range(4, 7);
    }
    X.push(point);
    y.push(isAnomaly ? 1 : 0);
  }
  return { X, y, driftAt, name: "drift-stream" };
}

export function injectOutliers(X, options = {}) {
  const contamination = options.contamination ?? 0.1;
  const scale = options.scale ?? 5;
  const rng = makeRng(options.seed ?? 42);
  const dim = X[0].length;
  const means = new Array(dim).fill(0);
  for (const row of X) for (let j = 0; j < dim; j++) means[j] += row[j] / X.length;
  const anomalyCount = Math.max(1, Math.round(X.length * contamination));
  const indices = new Set(rng.sampleIndices(X.length, anomalyCount, false));
  const outX = X.map((row) => row.slice());
  const y = X.map(() => 0);
  for (const index of indices) {
    for (let j = 0; j < dim; j++) {
      outX[index][j] = means[j] + rng.sign() * scale * rng.range(0.7, 1.4);
    }
    y[index] = 1;
  }
  return { X: outX, y };
}

export function makeBenchmarkSuite(options = {}) {
  const seed = options.seed ?? 42;
  const n = options.n ?? 400;
  return [
    makeGaussianBlobs({ n, seed }),
    makeMultiCluster({ n, seed: seed + 1 }),
    makeCorrelated({ n, seed: seed + 2 }),
    makeRing({ n, seed: seed + 3 }),
    makeMoons({ n, seed: seed + 4 }),
    makeSubspaceAnomalies({ n, seed: seed + 5 }),
    makeHeavyTail({ n, seed: seed + 6 }),
    makeUniformBackground({ n, seed: seed + 7 }),
  ];
}

export const GENERATORS = {
  "gaussian-blobs": makeGaussianBlobs,
  "multi-cluster": makeMultiCluster,
  correlated: makeCorrelated,
  subspace: makeSubspaceAnomalies,
  ring: makeRing,
  moons: makeMoons,
  "heavy-tail": makeHeavyTail,
  "uniform-background": makeUniformBackground,
  "time-series": makeTimeSeries,
  "drift-stream": makeDriftStream,
};

export function makeDataset(name, options = {}) {
  const generator = GENERATORS[name];
  if (!generator) throw new RangeError(`unknown generator: ${name}`);
  return generator(options);
}
