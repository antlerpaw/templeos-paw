// ml12 anomaly detection module (TempleOS-paw run20).
// Pure ESM, zero dependencies. Convention: higher score = more anomalous,
// label 1 = anomaly, every stochastic component takes an explicit seed.
import { AutoencoderDetector, VariationalAutoencoderLite } from "./autoencoder.mjs";
import {
  GaussianMixtureDetector,
  MahalanobisDetector,
  PcaDetector,
  RobustPcaDetector,
} from "./covariance.mjs";
import { BaggingDetector, EnsembleDetector } from "./ensemble.mjs";
import {
  ExtendedIsolationForest,
  IsolationForest,
  RandomPartitionScorer,
} from "./isolation.mjs";
import {
  CopodDetector,
  EcodDetector,
  HbosDetector,
  KernelPcaDetector,
  OneClassSvmLite,
} from "./kernel.mjs";
import {
  AbodDetector,
  CofDetector,
  KnnDetector,
  LofDetector,
  OdinDetector,
} from "./neighbors.mjs";

export const ML12_VERSION = "1.0.0";

export * from "./rng.mjs";
export * from "./linalg.mjs";
export * from "./stats.mjs";
export * from "./base.mjs";
export * from "./isolation.mjs";
export * from "./neighbors.mjs";
export * from "./covariance.mjs";
export * from "./autoencoder.mjs";
export * from "./kernel.mjs";
export * from "./streaming.mjs";
export * from "./metrics.mjs";
export * from "./generators.mjs";
export * from "./ensemble.mjs";

export const DETECTOR_REGISTRY = {
  IsolationForest,
  ExtendedIsolationForest,
  RandomPartitionScorer,
  KnnDetector,
  LofDetector,
  CofDetector,
  AbodDetector,
  OdinDetector,
  MahalanobisDetector,
  GaussianMixtureDetector,
  PcaDetector,
  RobustPcaDetector,
  AutoencoderDetector,
  VariationalAutoencoderLite,
  OneClassSvmLite,
  EcodDetector,
  CopodDetector,
  HbosDetector,
  KernelPcaDetector,
  EnsembleDetector,
};

export const DETECTOR_NAMES = Object.keys(DETECTOR_REGISTRY);

const ALIASES = {
  iforest: "IsolationForest",
  "isolation-forest": "IsolationForest",
  eif: "ExtendedIsolationForest",
  "extended-isolation-forest": "ExtendedIsolationForest",
  knn: "KnnDetector",
  lof: "LofDetector",
  cof: "CofDetector",
  abod: "AbodDetector",
  odin: "OdinDetector",
  mahalanobis: "MahalanobisDetector",
  gmm: "GaussianMixtureDetector",
  pca: "PcaDetector",
  "robust-pca": "RobustPcaDetector",
  autoencoder: "AutoencoderDetector",
  vae: "VariationalAutoencoderLite",
  ocsvm: "OneClassSvmLite",
  "one-class-svm": "OneClassSvmLite",
  ecod: "EcodDetector",
  copod: "CopodDetector",
  hbos: "HbosDetector",
  kpca: "KernelPcaDetector",
  "kernel-pca": "KernelPcaDetector",
};

export function createDetector(name, options = {}) {
  const canonical = ALIASES[name] ?? name;
  const DetectorClass = DETECTOR_REGISTRY[canonical];
  if (!DetectorClass) {
    throw new RangeError(
      `unknown detector "${name}"; known: ${DETECTOR_NAMES.join(", ")}`,
    );
  }
  if (canonical === "EnsembleDetector") {
    const memberNames = options.members ?? ["iforest", "lof", "ecod"];
    const members = memberNames.map((memberName) =>
      createDetector(memberName, options.memberOptions ?? {}),
    );
    return new EnsembleDetector(members, options);
  }
  return new DetectorClass(options);
}

export function createDefaultEnsemble(options = {}) {
  const members = [
    new IsolationForest({ seed: options.seed ?? 42, nTrees: 120 }),
    new LofDetector({ k: 20 }),
    new MahalanobisDetector({ seed: options.seed ?? 42 }),
    new EcodDetector(),
    new PcaDetector(),
  ];
  return new EnsembleDetector(members, options);
}

export { BaggingDetector, EnsembleDetector };
