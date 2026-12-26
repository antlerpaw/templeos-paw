import { add, crossEntropy, scale } from './autograd.mjs';
import { AdamW, LRScheduler, clipGradNorm, gradNorm } from './optim.mjs';
import { Rng } from './rng.mjs';
import { BPETokenizer } from './tokenizer.mjs';
import { GPT } from './transformer.mjs';
export const TOY_CORPUS = [
  'osaka patrzy w chmury i chmury patrzą na osakę',
  'sata andagi jest ciepłe i słodkie jak sen',
  'mały kot śpi pod oknem a okno śpi pod kotem',
  'chiyo uczy osakę liczyć gwiazdy nad miastem',
  'sata andagi sata andagi chmura chmura sen',
  'osaka je sata andagi i uśmiecha się powoli',
  'kot patrzy na chmury chmury patrzą na kota',
  'powoli powoli dzień płynie jak ciepła rzeka',
].join('\n');
export function makeBatch(ids, seqLength, batchSize, rng) {
  if (ids.length <= seqLength) {
    throw new RangeError('corpus ids must be longer than seqLength');
  }
  const inputs = [];
  const targets = [];
  for (let b = 0; b < batchSize; b++) {
    const start = rng.int(ids.length - seqLength);
    inputs.push(ids.slice(start, start + seqLength));
    targets.push(ids.slice(start + 1, start + seqLength + 1));
  }
  return { inputs, targets };
}
export function batchLoss(model, batch, options = {}) {
  let total = null;
  for (let b = 0; b < batch.inputs.length; b++) {
    const logits = model.forward(batch.inputs[b], options);
    const loss = crossEntropy(logits, batch.targets[b], options.labelSmoothing ?? 0);
    total = total === null ? loss : add(total, loss);
  }
  if (batch.inputs.length > 1) {
    total = scale(total, 1 / batch.inputs.length);
  }
  return total;
}
export function evaluateLoss(model, ids, seqLength, options = {}) {
  const rng = new Rng(options.seed ?? 999);
  const batches = options.batches ?? 8;
  const batchSize = options.batchSize ?? 4;
  let total = 0;
  for (let i = 0; i < batches; i++) {
    const batch = makeBatch(ids, seqLength, batchSize, rng);
    total += batchLoss(model, batch).item();
  }
  return total / batches;
}
export function perplexity(model, ids, seqLength, options = {}) {
  const loss = evaluateLoss(model, ids, seqLength, options);
  return Math.exp(loss);
}
export function sequencePerplexity(model, ids) {
  if (ids.length < 2) {
    throw new RangeError('sequence needs at least two tokens');
  }
  const inputs = ids.slice(0, -1);
  const targets = ids.slice(1);
  const loss = model.lossValue(inputs, targets);
  return Math.exp(loss);
}
export function trainModel(model, ids, options = {}) {
  const steps = options.steps ?? 100;
  const seqLength = options.seqLength ?? 16;
  const batchSize = options.batchSize ?? 4;
  const peakLr = options.lr ?? 3e-3;
  const warmupSteps = options.warmupSteps ?? Math.min(10, Math.floor(steps / 10));
  const maxGradNorm = options.maxGradNorm ?? 1.0;
  const rng = new Rng(options.seed ?? 1234);
  const params = model.params();
  const optimizer = new AdamW(params, {
    lr: peakLr,
    weightDecay: options.weightDecay ?? 0.0,
    beta1: options.beta1 ?? 0.9,
    beta2: options.beta2 ?? 0.95,
  });
  const scheduler = new LRScheduler(options.schedule ?? 'cosine', {
    totalSteps: steps,
    warmupSteps,
    peakLr,
    minRatio: options.minLrRatio ?? 0.1,
  });
  const history = [];
  for (let step = 0; step < steps; step++) {
    const batch = makeBatch(ids, seqLength, batchSize, rng);
    optimizer.zeroGrad();
    const loss = batchLoss(model, batch, {
      training: model.config.dropout > 0,
      rng,
      labelSmoothing: options.labelSmoothing ?? 0,
    });
    const lossValue = loss.item();
    loss.backward();
    const normBeforeClip = gradNorm(params);
    clipGradNorm(params, maxGradNorm);
    const lr = scheduler.next();
    optimizer.step(lr);
    history.push({ step, loss: lossValue, lr, gradNorm: normBeforeClip });
    if (options.onStep) {
      options.onStep(history[history.length - 1]);
    }
  }
  return { history, optimizer, scheduler };
}
export function trainToy(options = {}) {
  const corpus = options.corpus ?? TOY_CORPUS.repeat(6);
  const tokenizer = new BPETokenizer().train([corpus], options.vocabSize ?? 96);
  const ids = tokenizer.encode(corpus);
  const model = new GPT({
    vocabSize: tokenizer.vocabSize,
    dModel: options.dModel ?? 32,
    nHead: options.nHead ?? 4,
    nLayer: options.nLayer ?? 2,
    maxSeq: options.maxSeq ?? 64,
    posType: options.posType ?? 'learned',
    seed: options.seed ?? 7,
    dropout: options.dropout ?? 0,
  });
  const seqLength = options.seqLength ?? 16;
  const initialLoss = evaluateLoss(model, ids, seqLength, { seed: 555 });
  const { history } = trainModel(model, ids, {
    steps: options.steps ?? 120,
    seqLength,
    batchSize: options.batchSize ?? 4,
    lr: options.lr ?? 5e-3,
    seed: options.trainSeed ?? 99,
  });
  const finalLoss = evaluateLoss(model, ids, seqLength, { seed: 555 });
  return {
    model,
    tokenizer,
    ids,
    history,
    initialLoss,
    finalLoss,
    initialPerplexity: Math.exp(initialLoss),
    finalPerplexity: Math.exp(finalLoss),
  };
}
export function gradCheck(lossFn, paramList, options = {}) {
  const eps = options.eps ?? 1e-5;
  const maxChecks = options.maxChecks ?? 40;
  const tolerance = options.tolerance ?? 1e-4;
  for (const entry of paramList) {
    entry.var.zeroGrad();
  }
  const loss = lossFn();
  loss.backward();
  const analytic = [];
  for (const entry of paramList) {
    analytic.push(Float64Array.from(entry.var.grad));
  }
  const rng = new Rng(options.seed ?? 2024);
  const candidates = [];
  paramList.forEach((entry, paramIndex) => {
    for (let i = 0; i < entry.var.size; i++) {
      candidates.push({ paramIndex, index: i });
    }
  });
  const chosen = rng.shuffle(candidates).slice(0, Math.min(maxChecks, candidates.length));
  let maxRelativeError = 0;
  let maxAbsoluteError = 0;
  const details = [];
  for (const choice of chosen) {
    const entry = paramList[choice.paramIndex];
    const original = entry.var.data[choice.index];
    entry.var.data[choice.index] = original + eps;
    const plus = lossFn().item();
    entry.var.data[choice.index] = original - eps;
    const minus = lossFn().item();
    entry.var.data[choice.index] = original;
    const numeric = (plus - minus) / (2 * eps);
    const exact = analytic[choice.paramIndex][choice.index];
    const absoluteError = Math.abs(numeric - exact);
    const relativeError = absoluteError / Math.max(1, Math.abs(numeric) + Math.abs(exact));
    maxAbsoluteError = Math.max(maxAbsoluteError, absoluteError);
    maxRelativeError = Math.max(maxRelativeError, relativeError);
    details.push({
      name: entry.name,
      index: choice.index,
      analytic: exact,
      numeric,
      absoluteError,
      relativeError,
    });
  }
  return {
    passed: maxRelativeError < tolerance,
    maxRelativeError,
    maxAbsoluteError,
    checks: chosen.length,
    details,
  };
}
export function checkModelGradients(model, ids, targets, options = {}) {
  return gradCheck(() => model.loss(ids, targets), model.params(), options);
}
export function movingAverage(values, window) {
  const out = [];
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= window) {
      sum -= values[i - window];
    }
    out.push(sum / Math.min(i + 1, window));
  }
  return out;
}
export function lossSummary(history) {
  if (history.length === 0) {
    throw new RangeError('history must be non-empty');
  }
  const losses = history.map((entry) => entry.loss);
  const firstWindow = losses.slice(0, Math.min(5, losses.length));
  const lastWindow = losses.slice(-Math.min(5, losses.length));
  const average = (values) => values.reduce((a, b) => a + b, 0) / values.length;
  return {
    steps: history.length,
    firstLoss: losses[0],
    lastLoss: losses[losses.length - 1],
    firstAverage: average(firstWindow),
    lastAverage: average(lastWindow),
    minLoss: Math.min(...losses),
    maxLoss: Math.max(...losses),
  };
}
