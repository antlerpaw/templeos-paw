import { Tensor } from './tensor.mjs';
import { Rng } from './rng.mjs';
function targetTensor(targets, shape) {
  if (targets instanceof Tensor) return targets;
  const flat = [];
  const walk = (value) => {
    if (Array.isArray(value)) value.forEach(walk);
    else flat.push(value);
  };
  walk(targets);
  if (typeof targets === 'number') {
    return Tensor.constant(new Float64Array(shape[0] * shape[1]).fill(targets), shape);
  }
  return Tensor.constant(Float64Array.from(flat), shape);
}
function reduceLoss(perElement, reduction) {
  if (reduction === 'mean') return perElement.meanAll();
  if (reduction === 'sum') return perElement.sumAll();
  if (reduction === 'none') return perElement;
  throw new RangeError(`unknown reduction ${reduction}`);
}
export function bceWithLogits(logits, targets, options = {}) {
  const target = targetTensor(targets, logits.shape);
  const smoothed = options.labelSmoothing
    ? target.scale(1 - options.labelSmoothing).add(
        Tensor.constantScalar(options.labelSmoothing * 0.5),
      )
    : target;
  const reluPart = logits.relu();
  const linearPart = logits.mul(smoothed);
  const logPart = logits.abs().neg().exp().add(Tensor.constantScalar(1)).log();
  let perElement = reluPart.sub(linearPart).add(logPart);
  if (options.posWeight) {
    const weights = smoothed.scale(options.posWeight - 1).add(Tensor.constantScalar(1));
    perElement = perElement.mul(weights);
  }
  return reduceLoss(perElement, options.reduction || 'mean');
}
export function binaryCrossEntropy(probabilities, targets, options = {}) {
  const target = targetTensor(targets, probabilities.shape);
  const eps = options.eps ?? 1e-7;
  const clipped = probabilities.clamp(eps, 1 - eps);
  const positive = target.mul(clipped.log());
  const negative = target.neg().add(Tensor.constantScalar(1)).mul(
    clipped.neg().add(Tensor.constantScalar(1)).log(),
  );
  return reduceLoss(positive.add(negative).neg(), options.reduction || 'mean');
}
export function mseLoss(prediction, targets, options = {}) {
  const target = targetTensor(targets, prediction.shape);
  return reduceLoss(prediction.sub(target).square(), options.reduction || 'mean');
}
export function maeLoss(prediction, targets, options = {}) {
  const target = targetTensor(targets, prediction.shape);
  return reduceLoss(prediction.sub(target).abs(), options.reduction || 'mean');
}
export function huberLoss(prediction, targets, delta = 1) {
  const target = targetTensor(targets, prediction.shape);
  const error = prediction.sub(target).abs();
  const maskData = new Float64Array(error.size);
  for (let i = 0; i < error.size; i++) maskData[i] = error.data[i] <= delta ? 1 : 0;
  const mask = Tensor.constant(maskData, [...error.shape]);
  const quadratic = error.square().scale(0.5);
  const linear = error.scale(delta).add(Tensor.constantScalar(-0.5 * delta * delta));
  return quadratic.mul(mask).add(linear.mul(mask.neg().add(Tensor.constantScalar(1)))).meanAll();
}
export function crossEntropy(logits, labels, options = {}) {
  const classes = logits.cols;
  const smoothing = options.labelSmoothing ?? 0;
  const targetData = new Float64Array(logits.rows * classes);
  labels.forEach((label, row) => {
    for (let c = 0; c < classes; c++) {
      targetData[row * classes + c] = smoothing / classes;
    }
    targetData[row * classes + label] += 1 - smoothing;
  });
  const target = Tensor.constant(targetData, [logits.rows, classes]);
  const logProbs = logits.logSoftmaxRows();
  return logProbs.mul(target).sumAxis(1).neg().meanAll();
}
export function ganDiscriminatorBce(realLogits, fakeLogits, options = {}) {
  const realTarget = options.realLabel ?? 1;
  const fakeTarget = options.fakeLabel ?? 0;
  const realLoss = bceWithLogits(realLogits, realTarget, options);
  const fakeLoss = bceWithLogits(fakeLogits, fakeTarget, options);
  return realLoss.add(fakeLoss).scale(0.5);
}
export function ganGeneratorBce(fakeLogits, options = {}) {
  if (options.saturating) {
    const probs = fakeLogits.sigmoid();
    return probs.add(Tensor.constantScalar(1e-7)).log().meanAll();
  }
  return bceWithLogits(fakeLogits, 1, options);
}
export function lsganDiscriminator(realScores, fakeScores) {
  const real = realScores.sub(Tensor.constantScalar(1)).square().meanAll();
  const fake = fakeScores.square().meanAll();
  return real.add(fake).scale(0.5);
}
export function lsganGenerator(fakeScores) {
  return fakeScores.sub(Tensor.constantScalar(1)).square().meanAll().scale(0.5);
}
export function hingeDiscriminator(realScores, fakeScores) {
  const real = realScores.neg().add(Tensor.constantScalar(1)).relu().meanAll();
  const fake = fakeScores.add(Tensor.constantScalar(1)).relu().meanAll();
  return real.add(fake);
}
export function hingeGenerator(fakeScores) {
  return fakeScores.neg().meanAll();
}
export function wganCriticLoss(realScores, fakeScores) {
  return fakeScores.meanAll().sub(realScores.meanAll());
}
export function wganGeneratorLoss(fakeScores) {
  return fakeScores.meanAll().neg();
}
export function relativisticDiscriminator(realScores, fakeScores) {
  const diff = realScores.sub(fakeScores.meanAll());
  return bceWithLogits(diff, 1);
}
export function relativisticGenerator(realScores, fakeScores) {
  const diff = fakeScores.sub(realScores.meanAll());
  return bceWithLogits(diff, 1);
}
export function featureMatchingLoss(realFeatures, fakeFeatures) {
  const realMean = realFeatures.meanAxis(0);
  const fakeMean = fakeFeatures.meanAxis(0);
  return fakeMean.sub(realMean.detach()).square().meanAll();
}
export function gradientPenalty(criticFn, real, fake, options = {}) {
  const rng = options.rng || new Rng(23);
  const batch = real.rows;
  const cols = real.cols;
  const alpha = new Float64Array(batch);
  for (let i = 0; i < batch; i++) alpha[i] = rng.next();
  const interpData = new Float64Array(batch * cols);
  for (let r = 0; r < batch; r++) {
    for (let c = 0; c < cols; c++) {
      const index = r * cols + c;
      interpData[index] = alpha[r] * real.data[index] + (1 - alpha[r]) * fake.data[index];
    }
  }
  const interp = new Tensor(interpData, [batch, cols]);
  interp.setName('gp-interp');
  const scores = criticFn(interp);
  scores.sumAll().backward({ materialize: false });
  const gradX = interp._gradTensor;
  if (!gradX) throw new Error('gradient penalty produced no input gradient');
  const norms = gradX.square().sumAxis(1).add(Tensor.constantScalar(1e-12)).sqrt();
  const penalty = norms.sub(Tensor.constantScalar(1)).square().meanAll();
  return options.lambda ? penalty.scale(options.lambda) : penalty;
}
export function r1Penalty(discriminatorFn, real, options = {}) {
  const input = new Tensor(Float64Array.from(real.data), [...real.shape]);
  const scores = discriminatorFn(input);
  scores.sumAll().backward({ materialize: false });
  const gradX = input._gradTensor;
  const penalty = gradX.square().sumAxis(1).meanAll().scale(0.5);
  return options.gamma ? penalty.scale(options.gamma) : penalty;
}
export function r2Penalty(discriminatorFn, fake, options = {}) {
  return r1Penalty(discriminatorFn, fake, options);
}
export function diversityLoss(fake, latent) {
  const batch = fake.rows;
  if (batch < 2) return Tensor.constantScalar(0);
  let fakeDistance = 0;
  let latentDistance = 0;
  const half = Math.floor(batch / 2);
  const fakeA = fake.sliceRows(0, half);
  const fakeB = fake.sliceRows(half, half * 2);
  const latentA = latent.sliceRows(0, half);
  const latentB = latent.sliceRows(half, half * 2);
  fakeDistance = fakeA.sub(fakeB).abs().meanAxis(1);
  latentDistance = latentA.sub(latentB).abs().meanAxis(1).add(Tensor.constantScalar(1e-6));
  return fakeDistance.div(latentDistance.detach()).meanAll().neg();
}
export function modeSeekingLoss(fake, latent) {
  return diversityLoss(fake, latent);
}
export function infoGanCategoricalLoss(classLogits, labels) {
  return crossEntropy(classLogits, labels);
}
export function infoGanContinuousLoss(predicted, actual) {
  return mseLoss(predicted, actual);
}
export function cycleConsistencyLoss(original, reconstructed) {
  return maeLoss(reconstructed, original.detach());
}
export function identityLoss(original, mapped) {
  return maeLoss(mapped, original.detach());
}
export function wganGpCriticLoss(criticFn, real, fake, realScores, fakeScores, options = {}) {
  const base = wganCriticLoss(realScores, fakeScores);
  const penalty = gradientPenalty(criticFn, real, fake, {
    rng: options.rng,
    lambda: options.lambda ?? 10,
  });
  return base.add(penalty);
}
export function discriminatorAccuracy(realLogits, fakeLogits) {
  let correct = 0;
  let total = 0;
  for (const value of realLogits.data) {
    total += 1;
    if (value > 0) correct += 1;
  }
  for (const value of fakeLogits.data) {
    total += 1;
    if (value < 0) correct += 1;
  }
  return total ? correct / total : 0;
}
export function logitStats(logits) {
  return {
    mean: logits.meanValue(),
    std: logits.stdValue(),
    min: logits.minValue(),
    max: logits.maxValue(),
    positiveFraction: Array.from(logits.data).filter((v) => v > 0).length / logits.size,
  };
}
