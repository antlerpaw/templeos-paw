import {
  Sequential,
  Dense,
  Conv2D,
  MaxPool2D,
  AvgPool2D,
  GlobalAvgPool2D,
  Flatten,
  Reshape,
  Embedding,
  LayerNorm,
  BatchNorm1d,
  Dropout,
  ActivationLayer,
  ResidualBlock,
} from "./layers.mjs";
import { loadParamsFromJSON } from "./training.mjs";

export function layerFromDescription(description) {
  switch (description.type) {
    case "Dense":
      return new Dense(description.inFeatures, description.outFeatures, {
        activation: description.activation,
        useBias: description.useBias,
      });
    case "Conv2D":
      return new Conv2D(description.inChannels, description.outChannels, description.kernelSize, {
        stride: description.stride,
        padding: description.padding,
        activation: description.activation,
        useBias: description.useBias,
      });
    case "MaxPool2D":
      return new MaxPool2D(description.kernelSize, {
        stride: description.stride,
        padding: description.padding,
      });
    case "AvgPool2D":
      return new AvgPool2D(description.kernelSize, { stride: description.stride });
    case "GlobalAvgPool2D":
      return new GlobalAvgPool2D();
    case "Flatten":
      return new Flatten();
    case "Reshape":
      return new Reshape(description.shape);
    case "Embedding":
      return new Embedding(description.numEmbeddings, description.embeddingDim, {
        paddingIdx: description.paddingIdx,
      });
    case "LayerNorm":
      return new LayerNorm(description.normalizedShape, { eps: description.eps });
    case "BatchNorm1d":
      return new BatchNorm1d(description.numFeatures, {
        eps: description.eps,
        momentum: description.momentum,
      });
    case "Dropout":
      return new Dropout(description.rate);
    case "Activation":
      return new ActivationLayer(description.activation);
    case "ResidualBlock":
      return new ResidualBlock(description.features, { activation: description.activation });
    case "Sequential":
      return new Sequential(description.layers.map((layer) => layerFromDescription(layer)));
    default:
      throw new RangeError(`cannot deserialize layer type ${description.type}`);
  }
}
export function modelFromJSON(json) {
  const parsed = typeof json === "string" ? JSON.parse(json) : json;
  if (parsed.format !== "templeos-paw-ml") throw new RangeError("unknown model format");
  if (parsed.version !== 1) throw new RangeError(`unsupported model version ${parsed.version}`);
  const model = layerFromDescription(parsed.architecture);
  loadParamsFromJSON(model.params(), parsed.params);
  return model;
}
export function classicModelToJSON(model) {
  if (model.centroids) {
    return JSON.stringify({ type: "KMeans", k: model.k, centroids: model.centroids, inertia: model.inertia });
  }
  if (model.coefficients) {
    return JSON.stringify({
      type: "LinearRegression",
      coefficients: model.coefficients,
      intercept: model.intercept,
    });
  }
  if (model.weights && model.classes) {
    return JSON.stringify({
      type: "LogisticRegression",
      classes: model.classes,
      weights: model.weights,
      biases: model.biases,
    });
  }
  if (model.components) {
    return JSON.stringify({
      type: "PCA",
      mean: model.mean,
      components: model.components,
      explainedVariance: model.explainedVariance,
      explainedVarianceRatio: model.explainedVarianceRatio,
    });
  }
  throw new RangeError("unsupported classic model for serialization");
}
