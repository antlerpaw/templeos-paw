import { Variable, zeroGrads, add } from "./autograd.mjs";
import { crossEntropyLoss, mseLoss, binaryCrossEntropyWithLogits, l2Penalty, l1Penalty } from "./losses.mjs";
import { batchIterator } from "./data.mjs";
import { ensureRng } from "./rng.mjs";
import { accuracyScore } from "./metrics.mjs";

export function predictLogits(model, X) {
  const wasTraining = model.training;
  if (model.eval) model.eval();
  try {
    const out = model.forward(Variable.from(X));
    return out;
  } finally {
    if (wasTraining && model.train) model.train();
  }
}
export function predictClasses(model, X) {
  const logits = predictLogits(model, X);
  if (logits.ndim !== 2) throw new RangeError("predictClasses needs 2D logits");
  const [rows, cols] = logits.shape;
  const predictions = [];
  for (let i = 0; i < rows; i++) {
    let best = 0;
    for (let j = 1; j < cols; j++) {
      if (logits.data[i * cols + j] > logits.data[i * cols + best]) best = j;
    }
    predictions.push(best);
  }
  return predictions;
}
export function predictProbabilities(model, X) {
  const logits = predictLogits(model, X);
  const [rows, cols] = logits.shape;
  const out = [];
  for (let i = 0; i < rows; i++) {
    let max = -Infinity;
    for (let j = 0; j < cols; j++) max = Math.max(max, logits.data[i * cols + j]);
    const exps = [];
    let sum = 0;
    for (let j = 0; j < cols; j++) {
      const value = Math.exp(logits.data[i * cols + j] - max);
      exps.push(value);
      sum += value;
    }
    out.push(exps.map((v) => v / sum));
  }
  return out;
}
function lossForBatch(model, batchX, batchY, task, options) {
  const output = model.forward(Variable.from(batchX));
  let loss;
  if (task === "classification") {
    loss = crossEntropyLoss(output, batchY, {
      labelSmoothing: options.labelSmoothing ?? 0,
      classWeights: options.classWeights ?? null,
    });
  } else if (task === "regression") {
    const targets = Array.isArray(batchY[0]) ? batchY : batchY.map((v) => [v]);
    loss = mseLoss(output, Variable.from(targets));
  } else if (task === "binary") {
    const targets = Array.isArray(batchY[0]) ? batchY : batchY.map((v) => [v]);
    loss = binaryCrossEntropyWithLogits(output, Variable.from(targets));
  } else if (task === "custom") {
    if (!options.lossFn) throw new RangeError("custom task needs lossFn");
    loss = options.lossFn(output, batchY, batchX);
  } else {
    throw new RangeError(`unknown task ${task}`);
  }
  const params = model.params();
  if (options.l2) loss = add(loss, l2Penalty(params, options.l2));
  if (options.l1) loss = add(loss, l1Penalty(params, options.l1));
  return { loss, output };
}
export class EarlyStopping {
  constructor(options = {}) {
    this.patience = options.patience ?? 10;
    this.minDelta = options.minDelta ?? 0;
    this.mode = options.mode ?? "min";
    this.best = null;
    this.bestEpoch = -1;
    this.counter = 0;
    this.bestParams = null;
  }
  snapshot(params) {
    return params.map((p) => Float64Array.from(p.data));
  }
  restore(params) {
    if (!this.bestParams) return false;
    params.forEach((param, i) => param.data.set(this.bestParams[i]));
    return true;
  }
  step(metric, epoch, params = null) {
    const improved = this.best === null
      || (this.mode === "min" ? metric < this.best - this.minDelta : metric > this.best + this.minDelta);
    if (improved) {
      this.best = metric;
      this.bestEpoch = epoch;
      this.counter = 0;
      if (params) this.bestParams = this.snapshot(params);
      return false;
    }
    this.counter += 1;
    return this.counter >= this.patience;
  }
}
export function trainModel(model, X, y, options = {}) {
  const optimizer = options.optimizer;
  if (!optimizer) throw new RangeError("trainModel needs an optimizer");
  const epochs = options.epochs ?? 100;
  const batchSize = options.batchSize ?? Math.min(32, X.length);
  const task = options.task ?? "classification";
  const seed = options.seed ?? 42;
  const shuffle = options.shuffle ?? true;
  const rng = ensureRng(seed);
  const history = { loss: [], accuracy: [], valLoss: [], valAccuracy: [], lr: [] };
  const earlyStopping = options.earlyStopping ?? null;
  const plateau = options.plateauScheduler ?? null;
  let stoppedEpoch = epochs - 1;
  for (let epoch = 0; epoch < epochs; epoch++) {
    if (model.train) model.train();
    const batches = batchIterator(X, y, {
      batchSize,
      shuffle,
      seed: rng.int(0, 1e9),
    });
    let epochLoss = 0;
    let seen = 0;
    for (const batch of batches) {
      optimizer.zeroGrad();
      const { loss } = lossForBatch(model, batch.X, batch.y, task, options);
      loss.backward();
      optimizer.step();
      epochLoss += loss.item() * batch.X.length;
      seen += batch.X.length;
    }
    const meanLoss = epochLoss / seen;
    history.loss.push(meanLoss);
    history.lr.push(optimizer.currentLr ? optimizer.currentLr() : optimizer.lr);
    if (task === "classification") {
      history.accuracy.push(accuracyScore(y, predictClasses(model, X)));
    }
    let monitored = meanLoss;
    if (options.validation) {
      const { X: valX, y: valY } = options.validation;
      const wasTraining = model.training;
      if (model.eval) model.eval();
      let valLossTotal = 0;
      const valBatches = batchIterator(valX, valY, { batchSize, shuffle: false });
      for (const batch of valBatches) {
        const { loss } = lossForBatch(model, batch.X, batch.y, task, options);
        valLossTotal += loss.item() * batch.X.length;
      }
      if (wasTraining && model.train) model.train();
      const valLoss = valLossTotal / valX.length;
      history.valLoss.push(valLoss);
      monitored = valLoss;
      if (task === "classification") {
        history.valAccuracy.push(accuracyScore(valY, predictClasses(model, valX)));
      }
    }
    if (plateau) plateau.step(monitored);
    if (options.onEpoch) {
      options.onEpoch({
        epoch,
        loss: meanLoss,
        accuracy: history.accuracy[history.accuracy.length - 1] ?? null,
        valLoss: history.valLoss[history.valLoss.length - 1] ?? null,
        lr: history.lr[history.lr.length - 1],
      });
    }
    if (earlyStopping && earlyStopping.step(monitored, epoch, model.params())) {
      stoppedEpoch = epoch;
      earlyStopping.restore(model.params());
      break;
    }
  }
  return { history, epochsRun: history.loss.length, stoppedEpoch };
}
export function evaluateModel(model, X, y, options = {}) {
  const task = options.task ?? "classification";
  const wasTraining = model.training;
  if (model.eval) model.eval();
  try {
    const { loss, output } = lossForBatch(model, X, y, task, options);
    const result = { loss: loss.item() };
    if (task === "classification") {
      result.accuracy = accuracyScore(y, predictClasses(model, X));
      result.predictions = predictClasses(model, X);
    } else {
      result.predictions = output.toArray();
    }
    return result;
  } finally {
    if (wasTraining && model.train) model.train();
  }
}
export function gradientCheck(scalarFn, params, options = {}) {
  const epsilon = options.epsilon ?? 1e-6;
  const tolerance = options.tolerance ?? 1e-5;
  zeroGrads(params);
  const loss = scalarFn();
  if (!(loss instanceof Variable) || loss.size !== 1) {
    throw new RangeError("scalarFn must return a scalar Variable");
  }
  loss.backward();
  const analytic = params.map((p) => Float64Array.from(p.grad));
  const details = [];
  let maxAbsoluteError = 0;
  let maxRelativeError = 0;
  params.forEach((param, paramIndex) => {
    for (let i = 0; i < param.size; i++) {
      const original = param.data[i];
      param.data[i] = original + epsilon;
      const plus = scalarFn().item();
      param.data[i] = original - epsilon;
      const minus = scalarFn().item();
      param.data[i] = original;
      const numeric = (plus - minus) / (2 * epsilon);
      const exact = analytic[paramIndex][i];
      const absoluteError = Math.abs(numeric - exact);
      const relativeError = absoluteError / Math.max(1e-8, Math.abs(numeric) + Math.abs(exact));
      maxAbsoluteError = Math.max(maxAbsoluteError, absoluteError);
      maxRelativeError = Math.max(maxRelativeError, relativeError);
      details.push({ paramIndex, index: i, analytic: exact, numeric, absoluteError, relativeError });
    }
  });
  zeroGrads(params);
  return {
    passed: maxRelativeError < tolerance || maxAbsoluteError < tolerance,
    maxAbsoluteError,
    maxRelativeError,
    checked: details.length,
    details,
  };
}
export function numericalGradient(scalarValueFn, params, epsilon = 1e-6) {
  return params.map((param) => {
    const grad = new Float64Array(param.size);
    for (let i = 0; i < param.size; i++) {
      const original = param.data[i];
      param.data[i] = original + epsilon;
      const plus = scalarValueFn();
      param.data[i] = original - epsilon;
      const minus = scalarValueFn();
      param.data[i] = original;
      grad[i] = (plus - minus) / (2 * epsilon);
    }
    return grad;
  });
}
export function crossValidate(makeModel, X, y, folds, options = {}) {
  const scores = [];
  folds.forEach((fold, index) => {
    const model = makeModel(index);
    const XTrain = fold.train.map((i) => X[i]);
    const yTrain = fold.train.map((i) => y[i]);
    const XTest = fold.test.map((i) => X[i]);
    const yTest = fold.test.map((i) => y[i]);
    if (options.train) options.train(model, XTrain, yTrain, index);
    else if (model.fit) model.fit(XTrain, yTrain);
    else throw new RangeError("crossValidate needs options.train or model.fit");
    let score;
    if (options.score) score = options.score(model, XTest, yTest, index);
    else score = accuracyScore(yTest, model.predict(XTest));
    scores.push(score);
  });
  const mean = scores.reduce((a, b) => a + b, 0) / scores.length;
  const variance = scores.reduce((s, v) => s + (v - mean) ** 2, 0) / scores.length;
  return { scores, mean, std: Math.sqrt(variance) };
}
export function paramsToJSON(params) {
  return params.map((param) => ({
    name: param.name,
    shape: [...param.shape],
    data: Array.from(param.data),
  }));
}
export function loadParamsFromJSON(params, json) {
  if (params.length !== json.length) throw new RangeError("param count mismatch");
  params.forEach((param, i) => {
    const saved = json[i];
    if (saved.shape.length !== param.shape.length
      || saved.shape.some((d, j) => d !== param.shape[j])) {
      throw new RangeError(`param ${i} shape mismatch`);
    }
    param.data.set(saved.data);
  });
  return params;
}
export function modelToJSON(model, metadata = {}) {
  if (!model.describe) throw new RangeError("model needs describe()");
  return {
    format: "templeos-paw-ml",
    version: 1,
    metadata,
    architecture: model.describe(),
    params: paramsToJSON(model.params()),
  };
}
export function serializeModel(model, metadata = {}) {
  return JSON.stringify(modelToJSON(model, metadata));
}
export function applyModelJSON(model, json) {
  const parsed = typeof json === "string" ? JSON.parse(json) : json;
  if (parsed.format !== "templeos-paw-ml") throw new RangeError("unknown model format");
  loadParamsFromJSON(model.params(), parsed.params);
  return model;
}
export function cloneParams(params) {
  return params.map((p) => Float64Array.from(p.data));
}
export function restoreParams(params, snapshot) {
  params.forEach((param, i) => param.data.set(snapshot[i]));
  return params;
}
export function countParameters(model) {
  return model.params().reduce((sum, p) => sum + p.size, 0);
}
export function weightStatistics(model) {
  const params = model.params();
  let count = 0;
  let sum = 0;
  let sumSquares = 0;
  let min = Infinity;
  let max = -Infinity;
  for (const param of params) {
    for (const value of param.data) {
      count += 1;
      sum += value;
      sumSquares += value * value;
      min = Math.min(min, value);
      max = Math.max(max, value);
    }
  }
  const mean = count ? sum / count : 0;
  const variance = count ? sumSquares / count - mean * mean : 0;
  return { count, mean, std: Math.sqrt(Math.max(0, variance)), min, max, norm: Math.sqrt(sumSquares) };
}
