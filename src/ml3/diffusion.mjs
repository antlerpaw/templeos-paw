import { SeededRNG } from "./rng.mjs";
export function clipArray(values, min = -1, max = 1) {
  const out = new Float64Array(values.length);
  for (let i = 0; i < values.length; i++) {
    out[i] = Math.min(max, Math.max(min, values[i]));
  }
  return out;
}
export function dynamicThreshold(values, percentile = 0.995) {
  const sorted = Array.from(values, (value) => Math.abs(value)).sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.floor(percentile * sorted.length));
  const threshold = Math.max(sorted[index] ?? 1, 1);
  const out = new Float64Array(values.length);
  for (let i = 0; i < values.length; i++) {
    out[i] = Math.min(threshold, Math.max(-threshold, values[i])) / threshold;
  }
  return out;
}
function labelsForBatch(labels, batchSize, fallback) {
  if (labels === null || labels === undefined) {
    return null;
  }
  if (typeof labels === "number") {
    return new Int32Array(batchSize).fill(labels);
  }
  if (labels.length !== batchSize) {
    throw new RangeError("labels length must match batchSize");
  }
  return Int32Array.from(labels);
}
export class Diffusion {
  constructor(schedule) {
    this.schedule = schedule;
  }
  predictEps(model, x, batchSize, timesteps, options = {}) {
    const labels = labelsForBatch(options.labels, batchSize, null);
    const guidanceScale = options.guidanceScale ?? 1;
    if (!labels || guidanceScale === 1 || !model.numClasses) {
      return model.predictArray(x, batchSize, timesteps, labels);
    }
    const unconditionalLabels = new Int32Array(batchSize).fill(model.nullLabel());
    const epsUnconditional = model.predictArray(x, batchSize, timesteps, unconditionalLabels);
    const epsConditional = model.predictArray(x, batchSize, timesteps, labels);
    const out = new Float64Array(x.length);
    for (let i = 0; i < x.length; i++) {
      out[i] = epsUnconditional[i] + guidanceScale * (epsConditional[i] - epsUnconditional[i]);
    }
    return out;
  }
  predictX0(model, x, batchSize, dim, timesteps, options = {}) {
    const eps = this.predictEps(model, x, batchSize, timesteps, options);
    const out = new Float64Array(x.length);
    for (let row = 0; row < batchSize; row++) {
      const t = timesteps[row];
      const sliceX = x.slice(row * dim, (row + 1) * dim);
      const sliceEps = eps.slice(row * dim, (row + 1) * dim);
      let x0 = this.schedule.predictX0FromEps(sliceX, t, sliceEps);
      if (options.dynamicThresholding) {
        x0 = dynamicThreshold(x0, options.thresholdPercentile ?? 0.995);
      } else if (options.clipX0 !== false) {
        x0 = clipArray(x0, options.clipMin ?? -1, options.clipMax ?? 1);
      }
      out.set(x0, row * dim);
    }
    return { x0: out, eps };
  }
  ddpmStep(model, x, batchSize, dim, t, options = {}) {
    const rng = options.rng ?? new SeededRNG(0);
    const timesteps = new Int32Array(batchSize).fill(t);
    const { x0 } = this.predictX0(model, x, batchSize, dim, timesteps, options);
    const out = new Float64Array(x.length);
    for (let row = 0; row < batchSize; row++) {
      const sliceX = x.slice(row * dim, (row + 1) * dim);
      const sliceX0 = x0.slice(row * dim, (row + 1) * dim);
      const mean = this.schedule.posteriorMean(sliceX0, sliceX, t);
      const variance = this.schedule.posteriorVariance[t];
      const noiseScale = t === 0 ? 0 : Math.sqrt(variance);
      for (let j = 0; j < dim; j++) {
        const noise = noiseScale > 0 ? rng.gaussian() : 0;
        out[row * dim + j] = mean[j] + noiseScale * noise;
      }
    }
    return out;
  }
  ddimStep(model, x, batchSize, dim, t, tPrev, options = {}) {
    const rng = options.rng ?? new SeededRNG(0);
    const eta = options.eta ?? 0;
    if (eta < 0 || eta > 1) {
      throw new RangeError("DDIM eta must lie in [0, 1]");
    }
    const timesteps = new Int32Array(batchSize).fill(t);
    const { x0, eps } = this.predictX0(model, x, batchSize, dim, timesteps, options);
    const alphabar = this.schedule.alphabars[t];
    const alphabarPrev = tPrev < 0 ? 1 : this.schedule.alphabars[tPrev];
    let sigma = 0;
    if (tPrev >= 0 && eta > 0) {
      const ratio = (1 - alphabarPrev) / (1 - alphabar);
      const term = 1 - alphabar / alphabarPrev;
      sigma = eta * Math.sqrt(Math.max(ratio * term, 0));
    }
    const directionScale = Math.sqrt(Math.max(1 - alphabarPrev - sigma * sigma, 0));
    const out = new Float64Array(x.length);
    for (let i = 0; i < x.length; i++) {
      const noise = sigma > 0 ? rng.gaussian() : 0;
      out[i] = Math.sqrt(alphabarPrev) * x0[i] + directionScale * eps[i] + sigma * noise;
    }
    return out;
  }
  sampleDDPM(model, options = {}) {
    const batchSize = options.batchSize ?? 1;
    const dim = options.dim ?? model.inputDim;
    const rng = options.rng ?? new SeededRNG(options.seed ?? 0);
    let x = options.initialNoise
      ? Float64Array.from(options.initialNoise)
      : rng.gaussianArray(batchSize * dim);
    const startT = options.startT ?? this.schedule.T - 1;
    const trajectory = options.returnTrajectory ? [Float64Array.from(x)] : null;
    for (let t = startT; t >= 0; t--) {
      x = this.ddpmStep(model, x, batchSize, dim, t, { ...options, rng });
      if (trajectory) {
        trajectory.push(Float64Array.from(x));
      }
      if (options.onStep) {
        options.onStep({ t, x: Float64Array.from(x), method: "ddpm" });
      }
    }
    return trajectory ? { samples: x, trajectory } : x;
  }
  sampleDDIM(model, options = {}) {
    const batchSize = options.batchSize ?? 1;
    const dim = options.dim ?? model.inputDim;
    const rng = options.rng ?? new SeededRNG(options.seed ?? 0);
    const numSteps = options.steps ?? 20;
    let timesteps = this.schedule.timestepSpacing(numSteps, options.spacing ?? "linspace");
    if (options.startT !== undefined) {
      timesteps = timesteps.filter((t) => t <= options.startT);
      if (!timesteps.includes(options.startT)) {
        timesteps.push(options.startT);
        timesteps.sort((a, b) => a - b);
      }
    }
    let x = options.initialNoise
      ? Float64Array.from(options.initialNoise)
      : rng.gaussianArray(batchSize * dim);
    const trajectory = options.returnTrajectory ? [Float64Array.from(x)] : null;
    const descending = [...timesteps].sort((a, b) => b - a);
    for (let index = 0; index < descending.length; index++) {
      const t = descending[index];
      const tPrev = index + 1 < descending.length ? descending[index + 1] : -1;
      x = this.ddimStep(model, x, batchSize, dim, t, tPrev, { ...options, rng });
      if (trajectory) {
        trajectory.push(Float64Array.from(x));
      }
      if (options.onStep) {
        options.onStep({ t, tPrev, x: Float64Array.from(x), method: "ddim" });
      }
    }
    return trajectory ? { samples: x, trajectory, timesteps: descending } : x;
  }
  sample(model, options = {}) {
    const method = options.method ?? "ddim";
    if (method === "ddpm") {
      return this.sampleDDPM(model, options);
    }
    if (method === "ddim") {
      return this.sampleDDIM(model, options);
    }
    throw new RangeError(`unknown sampling method ${method}`);
  }
  inpaint(model, options = {}) {
    const known = options.known;
    const mask = options.mask;
    if (!known || !mask || known.length !== mask.length) {
      throw new RangeError("inpaint requires known and mask of equal length");
    }
    const batchSize = options.batchSize ?? 1;
    const dim = options.dim ?? model.inputDim;
    if (known.length !== batchSize * dim) {
      throw new RangeError("inpaint known length does not match batch*dim");
    }
    const rng = options.rng ?? new SeededRNG(options.seed ?? 0);
    const method = options.method ?? "ddim";
    const steps = options.steps ?? 30;
    let timesteps;
    if (method === "ddpm") {
      timesteps = Array.from({ length: this.schedule.T }, (_, t) => t).reverse();
    } else {
      timesteps = this.schedule.timestepSpacing(steps, options.spacing ?? "linspace").reverse();
    }
    let x = rng.gaussianArray(batchSize * dim);
    const firstT = timesteps[0];
    const knownNoised = this.schedule.qSampleBatch(
      known,
      batchSize,
      dim,
      new Int32Array(batchSize).fill(firstT),
      rng.gaussianArray(batchSize * dim),
    );
    for (let i = 0; i < x.length; i++) {
      if (mask[i] > 0.5) {
        x[i] = knownNoised[i];
      }
    }
    const trajectory = options.returnTrajectory ? [Float64Array.from(x)] : null;
    for (let index = 0; index < timesteps.length; index++) {
      const t = timesteps[index];
      const tPrev = index + 1 < timesteps.length ? timesteps[index + 1] : -1;
      if (method === "ddpm") {
        x = this.ddpmStep(model, x, batchSize, dim, t, { ...options, rng });
      } else {
        x = this.ddimStep(model, x, batchSize, dim, t, tPrev, { ...options, rng });
      }
      if (tPrev >= 0) {
        const renoised = this.schedule.qSampleBatch(
          known,
          batchSize,
          dim,
          new Int32Array(batchSize).fill(tPrev),
          rng.gaussianArray(batchSize * dim),
        );
        for (let i = 0; i < x.length; i++) {
          if (mask[i] > 0.5) {
            x[i] = renoised[i];
          }
        }
      } else {
        for (let i = 0; i < x.length; i++) {
          if (mask[i] > 0.5) {
            x[i] = known[i];
          }
        }
      }
      if (trajectory) {
        trajectory.push(Float64Array.from(x));
      }
    }
    return trajectory ? { samples: x, trajectory } : x;
  }
  img2img(model, options = {}) {
    const init = options.init;
    if (!init) {
      throw new RangeError("img2img requires init samples");
    }
    const batchSize = options.batchSize ?? 1;
    const dim = options.dim ?? model.inputDim;
    if (init.length !== batchSize * dim) {
      throw new RangeError("img2img init length does not match batch*dim");
    }
    const strength = options.strength ?? 0.5;
    if (strength < 0 || strength > 1) {
      throw new RangeError("img2img strength must lie in [0, 1]");
    }
    if (strength === 0) {
      return Float64Array.from(init);
    }
    const rng = options.rng ?? new SeededRNG(options.seed ?? 0);
    const startT = Math.max(0, Math.round(strength * (this.schedule.T - 1)));
    const noise = rng.gaussianArray(batchSize * dim);
    const xt = this.schedule.qSampleBatch(
      init,
      batchSize,
      dim,
      new Int32Array(batchSize).fill(startT),
      noise,
    );
    const method = options.method ?? "ddim";
    if (method === "ddpm") {
      return this.sampleDDPM(model, {
        ...options,
        batchSize,
        dim,
        rng,
        initialNoise: xt,
        startT,
      });
    }
    const totalSteps = options.steps ?? 30;
    const effectiveSteps = Math.max(1, Math.round(totalSteps * strength));
    return this.sampleDDIM(model, {
      ...options,
      batchSize,
      dim,
      rng,
      initialNoise: xt,
      startT,
      steps: effectiveSteps,
    });
  }
  interpolate(model, options = {}) {
    const batchSize = 1;
    const dim = options.dim ?? model.inputDim;
    const rng = options.rng ?? new SeededRNG(options.seed ?? 0);
    const noiseA = rng.gaussianArray(dim);
    const noiseB = rng.gaussianArray(dim);
    const alpha = options.alpha ?? 0.5;
    const mixed = new Float64Array(dim);
    const theta = alpha * Math.PI * 0.5;
    for (let i = 0; i < dim; i++) {
      mixed[i] = Math.cos(theta) * noiseA[i] + Math.sin(theta) * noiseB[i];
    }
    return this.sample(model, {
      ...options,
      batchSize,
      dim,
      rng,
      initialNoise: mixed,
    });
  }
}
export function classifierFreeGuidance(epsUnconditional, epsConditional, guidanceScale) {
  if (epsUnconditional.length !== epsConditional.length) {
    throw new RangeError("CFG eps length mismatch");
  }
  const out = new Float64Array(epsUnconditional.length);
  for (let i = 0; i < out.length; i++) {
    out[i] = epsUnconditional[i] + guidanceScale * (epsConditional[i] - epsUnconditional[i]);
  }
  return out;
}
export function makeMask(dim, predicate) {
  const mask = new Float64Array(dim);
  for (let i = 0; i < dim; i++) {
    mask[i] = predicate(i) ? 1 : 0;
  }
  return mask;
}
export function rectangularMask(height, width, top, left, maskHeight, maskWidth, knownInside = false) {
  const mask = new Float64Array(height * width);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const inside = y >= top && y < top + maskHeight && x >= left && x < left + maskWidth;
      mask[y * width + x] = inside === knownInside ? 1 : 0;
      if (!knownInside) {
        mask[y * width + x] = inside ? 0 : 1;
      }
    }
  }
  return mask;
}
