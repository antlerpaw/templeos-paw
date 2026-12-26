import { Tensor } from "./tensor.mjs";
import { Linear } from "./layers.mjs";
import { RNG, kaimingStd, softmaxArray, argmax } from "./rng.mjs";
import { validateImage } from "./image.mjs";

function makeParam(data, shape, name, decay = true) {
  return { data, grad: new Float64Array(data.length), shape, name, decay, size: data.length };
}

export class Conv2d {
  constructor(inChannels, outChannels, kernelSize, opts = {}) {
    const rng = opts.rng || new RNG(opts.seed ?? 31);
    this.inChannels = inChannels;
    this.outChannels = outChannels;
    this.kernelSize = kernelSize;
    this.stride = opts.stride ?? 1;
    this.padding = opts.padding ?? Math.floor(kernelSize / 2);
    this.name = opts.name || "conv";
    const fanIn = inChannels * kernelSize * kernelSize;
    const w = new Float64Array(outChannels * fanIn);
    rng.fillNormal(w, 0, kaimingStd(fanIn));
    this.weight = makeParam(w, [outChannels, inChannels, kernelSize, kernelSize], `${this.name}.weight`, true);
    this.bias = makeParam(new Float64Array(outChannels), [outChannels], `${this.name}.bias`, false);
    this._cache = null;
  }
  outputSize(h, w) {
    const oh = Math.floor((h + 2 * this.padding - this.kernelSize) / this.stride) + 1;
    const ow = Math.floor((w + 2 * this.padding - this.kernelSize) / this.stride) + 1;
    return [oh, ow];
  }
  forward(img) {
    validateImage(img);
    if (img.c !== this.inChannels) throw new RangeError("conv channel mismatch");
    const [oh, ow] = this.outputSize(img.h, img.w);
    const out = { data: new Float64Array(oh * ow * this.outChannels), h: oh, w: ow, c: this.outChannels, label: img.label };
    const k = this.kernelSize;
    for (let oc = 0; oc < this.outChannels; oc++) {
      for (let oy = 0; oy < oh; oy++) {
        for (let ox = 0; ox < ow; ox++) {
          let s = this.bias.data[oc];
          for (let ic = 0; ic < this.inChannels; ic++) {
            for (let ky = 0; ky < k; ky++) {
              const iy = oy * this.stride + ky - this.padding;
              if (iy < 0 || iy >= img.h) continue;
              for (let kx = 0; kx < k; kx++) {
                const ix = ox * this.stride + kx - this.padding;
                if (ix < 0 || ix >= img.w) continue;
                const wIdx = ((oc * this.inChannels + ic) * k + ky) * k + kx;
                s += img.data[(iy * img.w + ix) * img.c + ic] * this.weight.data[wIdx];
              }
            }
          }
          out.data[(oy * ow + ox) * this.outChannels + oc] = s;
        }
      }
    }
    this._cache = { input: img, oh, ow };
    return out;
  }
  backward(gradOut) {
    if (!this._cache) throw new Error("Conv2d.backward before forward");
    const { input, oh, ow } = this._cache;
    const k = this.kernelSize;
    const gradInput = {
      data: new Float64Array(input.data.length),
      h: input.h,
      w: input.w,
      c: input.c,
      label: input.label,
    };
    for (let oc = 0; oc < this.outChannels; oc++) {
      for (let oy = 0; oy < oh; oy++) {
        for (let ox = 0; ox < ow; ox++) {
          const g = gradOut.data[(oy * ow + ox) * this.outChannels + oc];
          this.bias.grad[oc] += g;
          for (let ic = 0; ic < this.inChannels; ic++) {
            for (let ky = 0; ky < k; ky++) {
              const iy = oy * this.stride + ky - this.padding;
              if (iy < 0 || iy >= input.h) continue;
              for (let kx = 0; kx < k; kx++) {
                const ix = ox * this.stride + kx - this.padding;
                if (ix < 0 || ix >= input.w) continue;
                const wIdx = ((oc * this.inChannels + ic) * k + ky) * k + kx;
                const inIdx = (iy * input.w + ix) * input.c + ic;
                this.weight.grad[wIdx] += g * input.data[inIdx];
                gradInput.data[inIdx] += g * this.weight.data[wIdx];
              }
            }
          }
        }
      }
    }
    return gradInput;
  }
  params() {
    return [this.weight, this.bias];
  }
  paramCount() {
    return this.weight.size + this.bias.size;
  }
}

export class DepthwiseConv2d {
  constructor(channels, kernelSize, opts = {}) {
    const rng = opts.rng || new RNG(opts.seed ?? 37);
    this.channels = channels;
    this.kernelSize = kernelSize;
    this.padding = opts.padding ?? Math.floor(kernelSize / 2);
    this.name = opts.name || "dwconv";
    const w = new Float64Array(channels * kernelSize * kernelSize);
    rng.fillNormal(w, 0, kaimingStd(kernelSize * kernelSize));
    this.weight = makeParam(w, [channels, kernelSize, kernelSize], `${this.name}.weight`, true);
    this.bias = makeParam(new Float64Array(channels), [channels], `${this.name}.bias`, false);
    this._cache = null;
  }
  forward(img) {
    const out = { data: new Float64Array(img.data.length), h: img.h, w: img.w, c: img.c, label: img.label };
    const k = this.kernelSize;
    for (let ch = 0; ch < this.channels; ch++) {
      for (let y = 0; y < img.h; y++) {
        for (let x = 0; x < img.w; x++) {
          let s = this.bias.data[ch];
          for (let ky = 0; ky < k; ky++) {
            const iy = y + ky - this.padding;
            if (iy < 0 || iy >= img.h) continue;
            for (let kx = 0; kx < k; kx++) {
              const ix = x + kx - this.padding;
              if (ix < 0 || ix >= img.w) continue;
              s += img.data[(iy * img.w + ix) * img.c + ch] * this.weight.data[(ch * k + ky) * k + kx];
            }
          }
          out.data[(y * img.w + x) * img.c + ch] = s;
        }
      }
    }
    this._cache = { input: img };
    return out;
  }
  backward(gradOut) {
    const { input } = this._cache;
    const k = this.kernelSize;
    const gradInput = { data: new Float64Array(input.data.length), h: input.h, w: input.w, c: input.c, label: input.label };
    for (let ch = 0; ch < this.channels; ch++) {
      for (let y = 0; y < input.h; y++) {
        for (let x = 0; x < input.w; x++) {
          const g = gradOut.data[(y * input.w + x) * input.c + ch];
          this.bias.grad[ch] += g;
          for (let ky = 0; ky < k; ky++) {
            const iy = y + ky - this.padding;
            if (iy < 0 || iy >= input.h) continue;
            for (let kx = 0; kx < k; kx++) {
              const ix = x + kx - this.padding;
              if (ix < 0 || ix >= input.w) continue;
              const wIdx = (ch * k + ky) * k + kx;
              const inIdx = (iy * input.w + ix) * input.c + ch;
              this.weight.grad[wIdx] += g * input.data[inIdx];
              gradInput.data[inIdx] += g * this.weight.data[wIdx];
            }
          }
        }
      }
    }
    return gradInput;
  }
  params() {
    return [this.weight, this.bias];
  }
  paramCount() {
    return this.weight.size + this.bias.size;
  }
}

export function reluImage(img) {
  const out = { data: new Float64Array(img.data.length), h: img.h, w: img.w, c: img.c, label: img.label };
  for (let i = 0; i < img.data.length; i++) out.data[i] = img.data[i] > 0 ? img.data[i] : 0;
  return out;
}
export function reluImageBackward(input, gradOut) {
  const out = { data: new Float64Array(input.data.length), h: input.h, w: input.w, c: input.c, label: input.label };
  for (let i = 0; i < input.data.length; i++) out.data[i] = input.data[i] > 0 ? gradOut.data[i] : 0;
  return out;
}
export function geluImage(img) {
  const out = { data: new Float64Array(img.data.length), h: img.h, w: img.w, c: img.c, label: img.label };
  for (let i = 0; i < img.data.length; i++) {
    const x = img.data[i];
    out.data[i] = 0.5 * x * (1 + Math.tanh(Math.sqrt(2 / Math.PI) * (x + 0.044715 * x * x * x)));
  }
  return out;
}

export class MaxPool2d {
  constructor(kernelSize = 2, stride = null) {
    this.kernelSize = kernelSize;
    this.stride = stride ?? kernelSize;
    this._cache = null;
  }
  forward(img) {
    const oh = Math.floor((img.h - this.kernelSize) / this.stride) + 1;
    const ow = Math.floor((img.w - this.kernelSize) / this.stride) + 1;
    const out = { data: new Float64Array(oh * ow * img.c), h: oh, w: ow, c: img.c, label: img.label };
    const argmaxIdx = new Int32Array(oh * ow * img.c);
    for (let ch = 0; ch < img.c; ch++) {
      for (let oy = 0; oy < oh; oy++) {
        for (let ox = 0; ox < ow; ox++) {
          let best = -Infinity;
          let bestIdx = -1;
          for (let ky = 0; ky < this.kernelSize; ky++) {
            for (let kx = 0; kx < this.kernelSize; kx++) {
              const iy = oy * this.stride + ky;
              const ix = ox * this.stride + kx;
              const idx = (iy * img.w + ix) * img.c + ch;
              if (img.data[idx] > best) {
                best = img.data[idx];
                bestIdx = idx;
              }
            }
          }
          const oIdx = (oy * ow + ox) * img.c + ch;
          out.data[oIdx] = best;
          argmaxIdx[oIdx] = bestIdx;
        }
      }
    }
    this._cache = { inputShape: [img.h, img.w, img.c], argmaxIdx, oh, ow };
    return out;
  }
  backward(gradOut) {
    const [h, w, c] = this._cache.inputShape;
    const gradInput = { data: new Float64Array(h * w * c), h, w, c, label: -1 };
    for (let i = 0; i < gradOut.data.length; i++) {
      gradInput.data[this._cache.argmaxIdx[i]] += gradOut.data[i];
    }
    return gradInput;
  }
  params() {
    return [];
  }
  paramCount() {
    return 0;
  }
}

export class AvgPool2d {
  constructor(kernelSize = 2, stride = null) {
    this.kernelSize = kernelSize;
    this.stride = stride ?? kernelSize;
    this._cache = null;
  }
  forward(img) {
    const oh = Math.floor((img.h - this.kernelSize) / this.stride) + 1;
    const ow = Math.floor((img.w - this.kernelSize) / this.stride) + 1;
    const out = { data: new Float64Array(oh * ow * img.c), h: oh, w: ow, c: img.c, label: img.label };
    const area = this.kernelSize * this.kernelSize;
    for (let ch = 0; ch < img.c; ch++)
      for (let oy = 0; oy < oh; oy++)
        for (let ox = 0; ox < ow; ox++) {
          let s = 0;
          for (let ky = 0; ky < this.kernelSize; ky++)
            for (let kx = 0; kx < this.kernelSize; kx++) {
              const iy = oy * this.stride + ky;
              const ix = ox * this.stride + kx;
              s += img.data[(iy * img.w + ix) * img.c + ch];
            }
          out.data[(oy * ow + ox) * img.c + ch] = s / area;
        }
    this._cache = { inputShape: [img.h, img.w, img.c] };
    return out;
  }
  backward(gradOut) {
    const [h, w, c] = this._cache.inputShape;
    const gradInput = { data: new Float64Array(h * w * c), h, w, c, label: -1 };
    const area = this.kernelSize * this.kernelSize;
    for (let ch = 0; ch < c; ch++)
      for (let oy = 0; oy < gradOut.h; oy++)
        for (let ox = 0; ox < gradOut.w; ox++) {
          const g = gradOut.data[(oy * gradOut.w + ox) * c + ch] / area;
          for (let ky = 0; ky < this.kernelSize; ky++)
            for (let kx = 0; kx < this.kernelSize; kx++) {
              const iy = oy * this.stride + ky;
              const ix = ox * this.stride + kx;
              gradInput.data[(iy * w + ix) * c + ch] += g;
            }
        }
    return gradInput;
  }
  params() {
    return [];
  }
  paramCount() {
    return 0;
  }
}

export function globalAvgPool(img) {
  const out = new Float64Array(img.c);
  for (let ch = 0; ch < img.c; ch++) {
    let s = 0;
    for (let y = 0; y < img.h; y++)
      for (let x = 0; x < img.w; x++) s += img.data[(y * img.w + x) * img.c + ch];
    out[ch] = s / (img.h * img.w);
  }
  return out;
}

export class BatchNorm2d {
  constructor(channels, opts = {}) {
    this.channels = channels;
    this.eps = opts.eps ?? 1e-5;
    this.momentum = opts.momentum ?? 0.1;
    this.name = opts.name || "bn";
    this.gamma = makeParam(new Float64Array(channels).fill(1), [channels], `${this.name}.gamma`, false);
    this.beta = makeParam(new Float64Array(channels), [channels], `${this.name}.beta`, false);
    this.runningMean = new Float64Array(channels);
    this.runningVar = new Float64Array(channels).fill(1);
    this._cache = null;
  }
  forward(img, training = true) {
    const out = { data: new Float64Array(img.data.length), h: img.h, w: img.w, c: img.c, label: img.label };
    const n = img.h * img.w;
    const means = new Float64Array(this.channels);
    const vars = new Float64Array(this.channels);
    const xhat = new Float64Array(img.data.length);
    for (let ch = 0; ch < this.channels; ch++) {
      if (training) {
        let s = 0;
        for (let i = 0; i < n; i++) s += img.data[i * img.c + ch];
        means[ch] = s / n;
        let v = 0;
        for (let i = 0; i < n; i++) {
          const d = img.data[i * img.c + ch] - means[ch];
          v += d * d;
        }
        vars[ch] = v / n;
        this.runningMean[ch] = (1 - this.momentum) * this.runningMean[ch] + this.momentum * means[ch];
        this.runningVar[ch] = (1 - this.momentum) * this.runningVar[ch] + this.momentum * vars[ch];
      } else {
        means[ch] = this.runningMean[ch];
        vars[ch] = this.runningVar[ch];
      }
      const inv = 1 / Math.sqrt(vars[ch] + this.eps);
      for (let i = 0; i < n; i++) {
        const idx = i * img.c + ch;
        xhat[idx] = (img.data[idx] - means[ch]) * inv;
        out.data[idx] = xhat[idx] * this.gamma.data[ch] + this.beta.data[ch];
      }
    }
    this._cache = { input: img, means, vars, xhat, training };
    return out;
  }
  backward(gradOut) {
    const { input, vars, xhat, training } = this._cache;
    const n = input.h * input.w;
    const gradInput = { data: new Float64Array(input.data.length), h: input.h, w: input.w, c: input.c, label: input.label };
    for (let ch = 0; ch < this.channels; ch++) {
      let sumG = 0;
      let sumGXhat = 0;
      for (let i = 0; i < n; i++) {
        const idx = i * input.c + ch;
        this.gamma.grad[ch] += gradOut.data[idx] * xhat[idx];
        this.beta.grad[ch] += gradOut.data[idx];
        sumG += gradOut.data[idx] * this.gamma.data[ch];
        sumGXhat += gradOut.data[idx] * this.gamma.data[ch] * xhat[idx];
      }
      const inv = 1 / Math.sqrt(vars[ch] + this.eps);
      for (let i = 0; i < n; i++) {
        const idx = i * input.c + ch;
        const dxh = gradOut.data[idx] * this.gamma.data[ch];
        gradInput.data[idx] = training
          ? (inv / n) * (n * dxh - sumG - xhat[idx] * sumGXhat)
          : dxh * inv;
      }
    }
    return gradInput;
  }
  params() {
    return [this.gamma, this.beta];
  }
  paramCount() {
    return 2 * this.channels;
  }
}

export class SimpleCNN {
  constructor(opts = {}) {
    const rng = opts.rng || new RNG(opts.seed ?? 41);
    this.imageSize = opts.imageSize ?? 12;
    this.inChannels = opts.inChannels ?? 1;
    this.numClasses = opts.numClasses ?? 4;
    this.channels = opts.channels || [8, 16];
    this.useBatchNorm = Boolean(opts.batchNorm);
    this.conv1 = new Conv2d(this.inChannels, this.channels[0], 3, { rng, name: "conv1" });
    this.bn1 = this.useBatchNorm ? new BatchNorm2d(this.channels[0], { name: "bn1" }) : null;
    this.pool1 = new MaxPool2d(2);
    this.conv2 = new Conv2d(this.channels[0], this.channels[1], 3, { rng, name: "conv2" });
    this.bn2 = this.useBatchNorm ? new BatchNorm2d(this.channels[1], { name: "bn2" }) : null;
    this.pool2 = new MaxPool2d(2);
    const afterPool = Math.floor(Math.floor(this.imageSize / 2) / 2);
    this.flatDim = afterPool * afterPool * this.channels[1];
    this.fc = new Linear(this.flatDim, this.numClasses, { rng, name: "fc", init: "xavier" });
    this._trace = null;
    this.config = {
      imageSize: this.imageSize,
      inChannels: this.inChannels,
      numClasses: this.numClasses,
      channels: [...this.channels],
    };
  }
  _features(img, training) {
    let h1 = this.conv1.forward(img);
    if (this.bn1) h1 = this.bn1.forward(h1, training);
    const a1 = reluImage(h1);
    const p1 = this.pool1.forward(a1);
    let h2 = this.conv2.forward(p1);
    if (this.bn2) h2 = this.bn2.forward(h2, training);
    const a2 = reluImage(h2);
    const p2 = this.pool2.forward(a2);
    return { h1, a1, p1, h2, a2, p2 };
  }
  forward(img, training = true) {
    const trace = this._features(img, training);
    const flat = new Tensor(Float64Array.from(trace.p2.data), [1, this.flatDim], { requiresGrad: true });
    const logits = this.fc.forward(flat);
    this._trace = { ...trace, flat };
    return logits;
  }
  backwardFromLogits() {
    const trace = this._trace;
    if (!trace) throw new Error("CNN backward before forward");
    const gradP2 = {
      data: Float64Array.from(trace.flat.grad),
      h: trace.p2.h,
      w: trace.p2.w,
      c: trace.p2.c,
      label: -1,
    };
    let g = this.pool2.backward(gradP2);
    g = reluImageBackward(trace.h2, g);
    if (this.bn2) g = this.bn2.backward(g);
    g = this.conv2.backward(g);
    g = this.pool1.backward(g);
    g = reluImageBackward(trace.h1, g);
    if (this.bn1) g = this.bn1.backward(g);
    const gradInput = this.conv1.backward(g);
    return gradInput;
  }
  predictLogits(img) {
    return Array.from(this.forward(img, false).data);
  }
  predictProba(img) {
    return softmaxArray(this.predictLogits(img));
  }
  predict(img) {
    return argmax(this.predictLogits(img));
  }
  params() {
    const ps = [...this.conv1.params()];
    if (this.bn1) ps.push(...this.bn1.params());
    ps.push(...this.conv2.params());
    if (this.bn2) ps.push(...this.bn2.params());
    ps.push(...this.fc.params());
    return ps;
  }
  paramCount() {
    return this.params().reduce((s, p) => s + p.data.length, 0);
  }
  zeroGrad() {
    for (const p of this.params()) p.grad.fill(0);
  }
  summary() {
    return `SimpleCNN image=${this.imageSize} channels=${this.channels.join("->")} flat=${this.flatDim} classes=${this.numClasses} params=${this.paramCount()}`;
  }
}

export function createCNN(opts = {}) {
  return new SimpleCNN(opts);
}
