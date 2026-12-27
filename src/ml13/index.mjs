export * from "./rng.mjs";
export * from "./linalg.mjs";
export * from "./generators.mjs";
export * from "./metrics.mjs";
export * from "./kmeans.mjs";
export * from "./gmm.mjs";
export * from "./density.mjs";
export * from "./hierarchical.mjs";
export * from "./spectral.mjs";
export * from "./selection.mjs";
export * from "./checkpoint.mjs";
import { KMeans, MiniBatchKMeans } from "./kmeans.mjs";
import { GaussianMixture, BayesianGaussianMixture } from "./gmm.mjs";
import { DBSCAN, HDBSCANLite, OPTICS, MeanShift } from "./density.mjs";
import { AgglomerativeClustering } from "./hierarchical.mjs";
import { SpectralClustering } from "./spectral.mjs";
export const MODEL_REGISTRY = {
  KMeans,
  MiniBatchKMeans,
  GaussianMixture,
  BayesianGaussianMixture,
  DBSCAN,
  MeanShift,
  AgglomerativeClustering,
  SpectralClustering,
  HDBSCANLite,
  OPTICS,
};
export function createClusterer(name, options = {}) {
  const normalized = String(name).toLowerCase().replace(/[-_]/g, "");
  const aliases = {
    kmeans: KMeans,
    minibatchkmeans: MiniBatchKMeans,
    gmm: GaussianMixture,
    gaussianmixture: GaussianMixture,
    bayesiangmm: BayesianGaussianMixture,
    dbscan: DBSCAN,
    hdbscan: HDBSCANLite,
    hdbscanlite: HDBSCANLite,
    optics: OPTICS,
    meanshift: MeanShift,
    hierarchical: AgglomerativeClustering,
    agglomerative: AgglomerativeClustering,
    spectral: SpectralClustering,
  };
  const ModelClass = aliases[normalized];
  if (!ModelClass) throw new RangeError(`unknown clusterer ${name}`);
  return new ModelClass(options);
}
export const ML13_VERSION = "run21-ml13-1.0.0";
export const ML13_SYSTEMS = [
  "k-means++",
  "mini-batch-kmeans",
  "bisecting-kmeans",
  "k-medoids-pam",
  "k-medians",
  "fuzzy-c-means",
  "spherical-kmeans",
  "gmm-em",
  "bayesian-gmm-lite",
  "dbscan",
  "hdbscan-lite",
  "optics",
  "mean-shift",
  "hierarchical-agglomerative",
  "hierarchical-divisive-diana",
  "spectral-clustering",
  "label-propagation",
  "silhouette",
  "davies-bouldin",
  "calinski-harabasz",
  "gap-statistic",
  "consensus-clustering",
  "seeded-generators",
  "checkpoints",
];
