// Quality measurement and in-loop filtering: MSE / PSNR / SSIM, frame
// differencing with scene-cut detection, a simple deblocking filter that
// smooths 8x8 block boundaries, and a blockiness metric to verify it helps.

import {
  assertPlane,
  clonePlane,
  createPlane,
  planeStats,
  sampleClamped,
} from './planes.mjs';

function assertSameDimensions(a, b, operation) {
  assertPlane(a, 'a');
  assertPlane(b, 'b');
  if (a.width !== b.width || a.height !== b.height) {
    throw new RangeError(`${operation} needs equal sizes, got ${a.width}x${a.height} and ${b.width}x${b.height}`);
  }
}

export function planeMse(a, b) {
  assertSameDimensions(a, b, 'planeMse');
  const count = a.width * a.height;
  let squaredError = 0;
  for (let i = 0; i < count; i += 1) {
    const difference = a.data[i] - b.data[i];
    squaredError += difference * difference;
  }
  return squaredError / count;
}

export function planeMae(a, b) {
  assertSameDimensions(a, b, 'planeMae');
  const count = a.width * a.height;
  let absoluteError = 0;
  for (let i = 0; i < count; i += 1) {
    absoluteError += Math.abs(a.data[i] - b.data[i]);
  }
  return absoluteError / count;
}

export function planeMaxError(a, b) {
  assertSameDimensions(a, b, 'planeMaxError');
  const count = a.width * a.height;
  let maxError = 0;
  for (let i = 0; i < count; i += 1) {
    const error = Math.abs(a.data[i] - b.data[i]);
    if (error > maxError) {
      maxError = error;
    }
  }
  return maxError;
}

export function psnrFromMse(mse, peak = 255) {
  if (mse <= 0) {
    return Infinity;
  }
  return 10 * Math.log10((peak * peak) / mse);
}

export function planePsnr(a, b, peak = 255) {
  return psnrFromMse(planeMse(a, b), peak);
}

export function planeSnr(a, b) {
  assertSameDimensions(a, b, 'planeSnr');
  const count = a.width * a.height;
  let signalPower = 0;
  let noisePower = 0;
  for (let i = 0; i < count; i += 1) {
    signalPower += a.data[i] * a.data[i];
    const difference = a.data[i] - b.data[i];
    noisePower += difference * difference;
  }
  if (noisePower === 0) {
    return Infinity;
  }
  return 10 * Math.log10(signalPower / noisePower);
}

export function rgbaMse(a, b) {
  if (a.length !== b.length) {
    throw new RangeError('RGBA buffers must have equal length');
  }
  const pixels = a.length / 4;
  let squaredError = 0;
  for (let i = 0; i < pixels; i += 1) {
    for (let channel = 0; channel < 3; channel += 1) {
      const difference = a[i * 4 + channel] - b[i * 4 + channel];
      squaredError += difference * difference;
    }
  }
  return squaredError / (pixels * 3);
}

export function rgbaPsnr(a, b) {
  return psnrFromMse(rgbaMse(a, b));
}

export function rgbaChannelPsnr(a, b) {
  if (a.length !== b.length) {
    throw new RangeError('RGBA buffers must have equal length');
  }
  const pixels = a.length / 4;
  const channelError = [0, 0, 0];
  for (let i = 0; i < pixels; i += 1) {
    for (let channel = 0; channel < 3; channel += 1) {
      const difference = a[i * 4 + channel] - b[i * 4 + channel];
      channelError[channel] += difference * difference;
    }
  }
  return {
    r: psnrFromMse(channelError[0] / pixels),
    g: psnrFromMse(channelError[1] / pixels),
    b: psnrFromMse(channelError[2] / pixels),
    overall: rgbaPsnr(a, b),
  };
}

export function planesPsnr(original, reconstructed) {
  const yMse = planeMse(original.y, reconstructed.y);
  const cbMse = planeMse(original.cb, reconstructed.cb);
  const crMse = planeMse(original.cr, reconstructed.cr);
  const weightedMse = (yMse * 4 + cbMse + crMse) / 6;
  return {
    y: psnrFromMse(yMse),
    cb: psnrFromMse(cbMse),
    cr: psnrFromMse(crMse),
    weighted: psnrFromMse(weightedMse),
    yMse,
    cbMse,
    crMse,
  };
}

export function planeSsim(a, b) {
  assertSameDimensions(a, b, 'planeSsim');
  const statsA = planeStats(a);
  const statsB = planeStats(b);
  const count = a.width * a.height;
  let covarianceSum = 0;
  for (let i = 0; i < count; i += 1) {
    covarianceSum += (a.data[i] - statsA.mean) * (b.data[i] - statsB.mean);
  }
  const covariance = covarianceSum / count;
  const c1 = (0.01 * 255) ** 2;
  const c2 = (0.03 * 255) ** 2;
  const numerator = (2 * statsA.mean * statsB.mean + c1) * (2 * covariance + c2);
  const denominator = (statsA.mean ** 2 + statsB.mean ** 2 + c1)
    * (statsA.variance + statsB.variance + c2);
  return numerator / denominator;
}

export function windowedSsim(a, b, windowSize = 8) {
  assertSameDimensions(a, b, 'windowedSsim');
  const c1 = (0.01 * 255) ** 2;
  const c2 = (0.03 * 255) ** 2;
  let ssimSum = 0;
  let windowCount = 0;
  for (let wy = 0; wy + windowSize <= a.height; wy += windowSize) {
    for (let wx = 0; wx + windowSize <= a.width; wx += windowSize) {
      let sumA = 0;
      let sumB = 0;
      const samples = windowSize * windowSize;
      for (let y = 0; y < windowSize; y += 1) {
        for (let x = 0; x < windowSize; x += 1) {
          sumA += a.data[(wy + y) * a.width + wx + x];
          sumB += b.data[(wy + y) * b.width + wx + x];
        }
      }
      const meanA = sumA / samples;
      const meanB = sumB / samples;
      let varianceA = 0;
      let varianceB = 0;
      let covariance = 0;
      for (let y = 0; y < windowSize; y += 1) {
        for (let x = 0; x < windowSize; x += 1) {
          const valueA = a.data[(wy + y) * a.width + wx + x] - meanA;
          const valueB = b.data[(wy + y) * b.width + wx + x] - meanB;
          varianceA += valueA * valueA;
          varianceB += valueB * valueB;
          covariance += valueA * valueB;
        }
      }
      varianceA /= samples;
      varianceB /= samples;
      covariance /= samples;
      const numerator = (2 * meanA * meanB + c1) * (2 * covariance + c2);
      const denominator = (meanA * meanA + meanB * meanB + c1)
        * (varianceA + varianceB + c2);
      ssimSum += numerator / denominator;
      windowCount += 1;
    }
  }
  if (windowCount === 0) {
    return planeSsim(a, b);
  }
  return ssimSum / windowCount;
}

export function frameDifference(current, reference) {
  assertSameDimensions(current, reference, 'frameDifference');
  const difference = createPlane(current.width, current.height, 0, Float64Array);
  const count = current.width * current.height;
  let absoluteSum = 0;
  let squaredSum = 0;
  let changedPixels = 0;
  let maxDifference = 0;
  for (let i = 0; i < count; i += 1) {
    const delta = current.data[i] - reference.data[i];
    difference.data[i] = delta;
    absoluteSum += Math.abs(delta);
    squaredSum += delta * delta;
    if (Math.abs(delta) > 8) {
      changedPixels += 1;
    }
    if (Math.abs(delta) > maxDifference) {
      maxDifference = Math.abs(delta);
    }
  }
  return {
    plane: difference,
    meanAbsolute: absoluteSum / count,
    mse: squaredSum / count,
    changedFraction: changedPixels / count,
    maxDifference,
  };
}

export function differenceMask(current, reference, threshold = 12) {
  assertSameDimensions(current, reference, 'differenceMask');
  const mask = createPlane(current.width, current.height, 0, Uint8ClampedArray);
  const count = current.width * current.height;
  let changed = 0;
  for (let i = 0; i < count; i += 1) {
    if (Math.abs(current.data[i] - reference.data[i]) > threshold) {
      mask.data[i] = 255;
      changed += 1;
    }
  }
  return { mask, changedFraction: changed / count };
}

export function sceneCutScore(current, reference) {
  const difference = frameDifference(current, reference);
  const histogramDistance = histogramIntersectionDistance(current, reference);
  const score = difference.changedFraction * 0.6
    + Math.min(1, difference.meanAbsolute / 64) * 0.25
    + histogramDistance * 0.15;
  return {
    score,
    changedFraction: difference.changedFraction,
    meanAbsolute: difference.meanAbsolute,
    histogramDistance,
  };
}

export function isSceneCut(current, reference, threshold = 0.45) {
  return sceneCutScore(current, reference).score >= threshold;
}

export function histogramIntersectionDistance(a, b, bins = 32) {
  const histogramA = new Float64Array(bins);
  const histogramB = new Float64Array(bins);
  const countA = a.width * a.height;
  const countB = b.width * b.height;
  for (let i = 0; i < countA; i += 1) {
    const bin = Math.min(bins - 1, Math.max(0, Math.floor(a.data[i] / 256 * bins)));
    histogramA[bin] += 1 / countA;
  }
  for (let i = 0; i < countB; i += 1) {
    const bin = Math.min(bins - 1, Math.max(0, Math.floor(b.data[i] / 256 * bins)));
    histogramB[bin] += 1 / countB;
  }
  let intersection = 0;
  for (let i = 0; i < bins; i += 1) {
    intersection += Math.min(histogramA[i], histogramB[i]);
  }
  return 1 - intersection;
}

export function residualStats(residual) {
  assertPlane(residual);
  const count = residual.width * residual.height;
  let absoluteSum = 0;
  let squaredSum = 0;
  let zeroCount = 0;
  for (let i = 0; i < count; i += 1) {
    const value = residual.data[i];
    absoluteSum += Math.abs(value);
    squaredSum += value * value;
    if (Math.abs(value) < 0.5) {
      zeroCount += 1;
    }
  }
  return {
    meanAbsolute: absoluteSum / count,
    energy: squaredSum,
    rms: Math.sqrt(squaredSum / count),
    nearZeroFraction: zeroCount / count,
  };
}

function deblockEdge(p2, p1, p0, q0, q1, q2, alpha, beta) {
  const boundaryStep = Math.abs(p0 - q0);
  if (boundaryStep >= alpha) {
    return null;
  }
  if (Math.abs(p1 - p0) >= beta || Math.abs(q1 - q0) >= beta) {
    return null;
  }
  const delta = Math.round(((q0 - p0) * 4 + (p1 - q1) + 4) / 8);
  const clipLimit = Math.max(1, Math.floor(alpha / 4));
  const clippedDelta = Math.min(clipLimit, Math.max(-clipLimit, delta));
  const newP0 = p0 + clippedDelta;
  const newQ0 = q0 - clippedDelta;
  let newP1 = p1;
  let newQ1 = q1;
  if (Math.abs(p2 - p0) < beta) {
    newP1 = p1 + Math.round((p2 + ((p0 + q0 + 1) >> 1) - p1 * 2) / 4);
  }
  if (Math.abs(q2 - q0) < beta) {
    newQ1 = q1 + Math.round((q2 + ((p0 + q0 + 1) >> 1) - q1 * 2) / 4);
  }
  return { p1: newP1, p0: newP0, q0: newQ0, q1: newQ1 };
}

export function deblockPlane(plane, options = {}) {
  assertPlane(plane);
  const blockSize = options.blockSize ?? 8;
  const strength = options.strength ?? 1;
  const alpha = Math.round((options.alpha ?? 18) * strength);
  const beta = Math.round((options.beta ?? 12) * strength);
  const out = clonePlane(plane);
  const get = (x, y) => sampleClamped(out, x, y);
  const set = (x, y, value) => {
    if (x >= 0 && x < out.width && y >= 0 && y < out.height) {
      out.data[y * out.width + x] = Math.min(255, Math.max(0, value));
    }
  };
  for (let boundaryX = blockSize; boundaryX < out.width; boundaryX += blockSize) {
    for (let y = 0; y < out.height; y += 1) {
      const result = deblockEdge(
        get(boundaryX - 3, y), get(boundaryX - 2, y), get(boundaryX - 1, y),
        get(boundaryX, y), get(boundaryX + 1, y), get(boundaryX + 2, y),
        alpha, beta,
      );
      if (result) {
        set(boundaryX - 2, y, result.p1);
        set(boundaryX - 1, y, result.p0);
        set(boundaryX, y, result.q0);
        set(boundaryX + 1, y, result.q1);
      }
    }
  }
  for (let boundaryY = blockSize; boundaryY < out.height; boundaryY += blockSize) {
    for (let x = 0; x < out.width; x += 1) {
      const result = deblockEdge(
        get(x, boundaryY - 3), get(x, boundaryY - 2), get(x, boundaryY - 1),
        get(x, boundaryY), get(x, boundaryY + 1), get(x, boundaryY + 2),
        alpha, beta,
      );
      if (result) {
        set(x, boundaryY - 2, result.p1);
        set(x, boundaryY - 1, result.p0);
        set(x, boundaryY, result.q0);
        set(x, boundaryY + 1, result.q1);
      }
    }
  }
  return out;
}

export function deblockPlanes(planes, options = {}) {
  return {
    y: deblockPlane(planes.y, options),
    cb: deblockPlane(planes.cb, options),
    cr: deblockPlane(planes.cr, options),
  };
}

export function blockinessMetric(plane, blockSize = 8) {
  assertPlane(plane);
  let boundarySum = 0;
  let boundaryCount = 0;
  let interiorSum = 0;
  let interiorCount = 0;
  for (let y = 0; y < plane.height; y += 1) {
    for (let x = 1; x < plane.width; x += 1) {
      const step = Math.abs(plane.data[y * plane.width + x] - plane.data[y * plane.width + x - 1]);
      if (x % blockSize === 0) {
        boundarySum += step;
        boundaryCount += 1;
      } else {
        interiorSum += step;
        interiorCount += 1;
      }
    }
  }
  for (let y = 1; y < plane.height; y += 1) {
    for (let x = 0; x < plane.width; x += 1) {
      const step = Math.abs(plane.data[y * plane.width + x] - plane.data[(y - 1) * plane.width + x]);
      if (y % blockSize === 0) {
        boundarySum += step;
        boundaryCount += 1;
      } else {
        interiorSum += step;
        interiorCount += 1;
      }
    }
  }
  const boundaryMean = boundaryCount === 0 ? 0 : boundarySum / boundaryCount;
  const interiorMean = interiorCount === 0 ? 0 : interiorSum / interiorCount;
  return {
    boundaryMean,
    interiorMean,
    ratio: interiorMean === 0 ? boundaryMean : boundaryMean / interiorMean,
    excess: Math.max(0, boundaryMean - interiorMean),
  };
}

export function psnrQualityLabel(psnr) {
  if (!Number.isFinite(psnr)) {
    return 'lossless';
  }
  if (psnr >= 45) {
    return 'excellent';
  }
  if (psnr >= 38) {
    return 'very good';
  }
  if (psnr >= 32) {
    return 'good';
  }
  if (psnr >= 26) {
    return 'fair';
  }
  if (psnr >= 20) {
    return 'poor';
  }
  return 'very poor';
}

export function compareFrames(original, reconstructed) {
  const mse = rgbaMse(original, reconstructed);
  const psnr = psnrFromMse(mse);
  let maxError = 0;
  let absoluteSum = 0;
  const pixels = original.length / 4;
  for (let i = 0; i < pixels; i += 1) {
    for (let channel = 0; channel < 3; channel += 1) {
      const error = Math.abs(original[i * 4 + channel] - reconstructed[i * 4 + channel]);
      absoluteSum += error;
      if (error > maxError) {
        maxError = error;
      }
    }
  }
  return {
    mse,
    psnr,
    mae: absoluteSum / (pixels * 3),
    maxError,
    label: psnrQualityLabel(psnr),
    channels: rgbaChannelPsnr(original, reconstructed),
  };
}
