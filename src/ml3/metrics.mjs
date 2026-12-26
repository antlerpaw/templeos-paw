import { SeededRNG } from "./rng.mjs";
export function rowsFromFlat(flat, batchSize, dim) {
  if (flat.length !== batchSize * dim) {
    throw new RangeError("rowsFromFlat shape mismatch");
  }
  const rows = [];
  for (let i = 0; i < batchSize; i++) {
    rows.push(Float64Array.from(flat.slice(i * dim, (i + 1) * dim)));
  }
  return rows;
}
export function meanVector(rows) {
  if (rows.length === 0) {
    throw new RangeError("meanVector requires rows");
  }
  const dim = rows[0].length;
  const mean = new Float64Array(dim);
  for (const row of rows) {
    for (let j = 0; j < dim; j++) {
      mean[j] += row[j];
    }
  }
  for (let j = 0; j < dim; j++) {
    mean[j] /= rows.length;
  }
  return mean;
}
export function covarianceMatrix(rows, regularization = 1e-6) {
  const mean = meanVector(rows);
  const dim = mean.length;
  const covariance = Array.from({ length: dim }, () => new Float64Array(dim));
  for (const row of rows) {
    for (let i = 0; i < dim; i++) {
      const diffI = row[i] - mean[i];
      for (let j = 0; j < dim; j++) {
        covariance[i][j] += diffI * (row[j] - mean[j]);
      }
    }
  }
  const denominator = Math.max(rows.length - 1, 1);
  for (let i = 0; i < dim; i++) {
    for (let j = 0; j < dim; j++) {
      covariance[i][j] /= denominator;
    }
    covariance[i][i] += regularization;
  }
  return covariance;
}
export function matrixMultiply(a, b) {
  const rows = a.length;
  const inner = b.length;
  const cols = b[0].length;
  const out = Array.from({ length: rows }, () => new Float64Array(cols));
  for (let i = 0; i < rows; i++) {
    for (let k = 0; k < inner; k++) {
      const value = a[i][k];
      for (let j = 0; j < cols; j++) {
        out[i][j] += value * b[k][j];
      }
    }
  }
  return out;
}
export function matrixTranspose(a) {
  const rows = a.length;
  const cols = a[0].length;
  const out = Array.from({ length: cols }, () => new Float64Array(rows));
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < cols; j++) {
      out[j][i] = a[i][j];
    }
  }
  return out;
}
export function matrixTrace(a) {
  let total = 0;
  for (let i = 0; i < a.length; i++) {
    total += a[i][i];
  }
  return total;
}
export function jacobiEigen(matrix, maxSweeps = 100, tolerance = 1e-12) {
  const size = matrix.length;
  const a = matrix.map((row) => Float64Array.from(row));
  const vectors = Array.from({ length: size }, (_, i) => {
    const row = new Float64Array(size);
    row[i] = 1;
    return row;
  });
  for (let sweep = 0; sweep < maxSweeps; sweep++) {
    let offDiagonal = 0;
    for (let i = 0; i < size; i++) {
      for (let j = i + 1; j < size; j++) {
        offDiagonal += a[i][j] * a[i][j];
      }
    }
    if (Math.sqrt(offDiagonal) < tolerance) {
      break;
    }
    for (let p = 0; p < size - 1; p++) {
      for (let q = p + 1; q < size; q++) {
        if (Math.abs(a[p][q]) < 1e-15) {
          continue;
        }
        const theta = 0.5 * Math.atan2(2 * a[p][q], a[q][q] - a[p][p]);
        const cosine = Math.cos(theta);
        const sine = Math.sin(theta);
        for (let k = 0; k < size; k++) {
          const akp = a[k][p];
          const akq = a[k][q];
          a[k][p] = cosine * akp - sine * akq;
          a[k][q] = sine * akp + cosine * akq;
        }
        for (let k = 0; k < size; k++) {
          const apk = a[p][k];
          const aqk = a[q][k];
          a[p][k] = cosine * apk - sine * aqk;
          a[q][k] = sine * apk + cosine * aqk;
        }
        for (let k = 0; k < size; k++) {
          const vkp = vectors[k][p];
          const vkq = vectors[k][q];
          vectors[k][p] = cosine * vkp - sine * vkq;
          vectors[k][q] = sine * vkp + cosine * vkq;
        }
      }
    }
  }
  const values = new Float64Array(size);
  for (let i = 0; i < size; i++) {
    values[i] = a[i][i];
  }
  return { values, vectors };
}
export function matrixSqrtSymmetric(matrix) {
  const { values, vectors } = jacobiEigen(matrix);
  const size = matrix.length;
  const scaled = Array.from({ length: size }, () => new Float64Array(size));
  for (let i = 0; i < size; i++) {
    for (let j = 0; j < size; j++) {
      scaled[i][j] = vectors[i][j] * Math.sqrt(Math.max(values[j], 0));
    }
  }
  return matrixMultiply(scaled, matrixTranspose(vectors));
}
export function frechetDistance(meanA, covarianceA, meanB, covarianceB) {
  let meanTerm = 0;
  for (let i = 0; i < meanA.length; i++) {
    meanTerm += (meanA[i] - meanB[i]) ** 2;
  }
  const sqrtA = matrixSqrtSymmetric(covarianceA);
  const middle = matrixMultiply(matrixMultiply(sqrtA, covarianceB), sqrtA);
  const sqrtMiddle = matrixSqrtSymmetric(middle);
  const traceTerm = matrixTrace(covarianceA) + matrixTrace(covarianceB) - 2 * matrixTrace(sqrtMiddle);
  return meanTerm + traceTerm;
}
export function randomProjection(rows, targetDim, rng = new SeededRNG(11)) {
  if (rows.length === 0) {
    return [];
  }
  const sourceDim = rows[0].length;
  if (sourceDim <= targetDim) {
    return rows.map((row) => Float64Array.from(row));
  }
  const projection = new Float64Array(sourceDim * targetDim);
  rng.fillGaussian(projection, 0, 1 / Math.sqrt(targetDim));
  return rows.map((row) => {
    const out = new Float64Array(targetDim);
    for (let i = 0; i < sourceDim; i++) {
      for (let j = 0; j < targetDim; j++) {
        out[j] += row[i] * projection[i * targetDim + j];
      }
    }
    return out;
  });
}
export function fidLike(realFlat, fakeFlat, batchReal, batchFake, dim, options = {}) {
  const featureDim = options.featureDim ?? Math.min(dim, 16);
  const rng = options.rng ?? new SeededRNG(11);
  let realRows = rowsFromFlat(realFlat, batchReal, dim);
  let fakeRows = rowsFromFlat(fakeFlat, batchFake, dim);
  realRows = randomProjection(realRows, featureDim, rng.clone());
  fakeRows = randomProjection(fakeRows, featureDim, rng.clone());
  const meanReal = meanVector(realRows);
  const meanFake = meanVector(fakeRows);
  const covarianceReal = covarianceMatrix(realRows, options.regularization ?? 1e-6);
  const covarianceFake = covarianceMatrix(fakeRows, options.regularization ?? 1e-6);
  const value = frechetDistance(meanReal, covarianceReal, meanFake, covarianceFake);
  return Math.max(value, 0);
}
export function entropy(probs) {
  let total = 0;
  for (const prob of probs) {
    if (prob > 0) {
      total -= prob * Math.log(prob);
    }
  }
  return total;
}
export function klDivergence(p, q) {
  let total = 0;
  for (let i = 0; i < p.length; i++) {
    if (p[i] > 0) {
      total += p[i] * Math.log(p[i] / Math.max(q[i], 1e-12));
    }
  }
  return total;
}
export function jsDivergence(p, q) {
  const middle = new Float64Array(p.length);
  for (let i = 0; i < p.length; i++) {
    middle[i] = 0.5 * (p[i] + q[i]);
  }
  return 0.5 * klDivergence(p, middle) + 0.5 * klDivergence(q, middle);
}
export function inceptionScoreLike(probRows) {
  if (probRows.length === 0) {
    throw new RangeError("inceptionScoreLike requires rows");
  }
  const classes = probRows[0].length;
  const marginal = new Float64Array(classes);
  for (const row of probRows) {
    for (let j = 0; j < classes; j++) {
      marginal[j] += row[j] / probRows.length;
    }
  }
  let totalKl = 0;
  for (const row of probRows) {
    totalKl += klDivergence(row, marginal);
  }
  const meanKl = totalKl / probRows.length;
  return {
    score: Math.exp(meanKl),
    meanKl,
    marginalEntropy: entropy(marginal),
    meanConditionalEntropy: probRows.reduce((sum, row) => sum + entropy(row), 0) / probRows.length,
  };
}
export function softmaxArray(values, temperature = 1) {
  let maximum = -Infinity;
  for (const value of values) {
    maximum = Math.max(maximum, value / temperature);
  }
  const out = new Float64Array(values.length);
  let total = 0;
  for (let i = 0; i < values.length; i++) {
    out[i] = Math.exp(values[i] / temperature - maximum);
    total += out[i];
  }
  for (let i = 0; i < out.length; i++) {
    out[i] /= total;
  }
  return out;
}
export function templateClassifierProbs(samples, batchSize, templates, temperature = 0.5) {
  const dim = templates[0].length;
  const rows = [];
  for (let i = 0; i < batchSize; i++) {
    const scores = new Float64Array(templates.length);
    for (let c = 0; c < templates.length; c++) {
      let distance = 0;
      for (let j = 0; j < dim; j++) {
        distance += (samples[i * dim + j] - templates[c][j]) ** 2;
      }
      scores[c] = -distance / dim;
    }
    rows.push(softmaxArray(scores, temperature));
  }
  return rows;
}
export function euclideanDistance(a, b) {
  let total = 0;
  for (let i = 0; i < a.length; i++) {
    total += (a[i] - b[i]) ** 2;
  }
  return Math.sqrt(total);
}
export function pairwiseDistances(rowsA, rowsB) {
  const distances = [];
  for (const a of rowsA) {
    const row = [];
    for (const b of rowsB) {
      row.push(euclideanDistance(a, b));
    }
    distances.push(row);
  }
  return distances;
}
export function mmdRbf(rowsA, rowsB, bandwidth = null) {
  const all = [...rowsA, ...rowsB];
  let sigma = bandwidth;
  if (!sigma) {
    let total = 0;
    let count = 0;
    for (let i = 0; i < all.length; i++) {
      for (let j = i + 1; j < all.length; j++) {
        total += euclideanDistance(all[i], all[j]);
        count += 1;
      }
    }
    sigma = count > 0 ? total / count : 1;
    if (sigma === 0) {
      sigma = 1;
    }
  }
  const kernel = (a, b) => {
    const distance = euclideanDistance(a, b);
    return Math.exp(-(distance * distance) / (2 * sigma * sigma));
  };
  let termAA = 0;
  for (const a of rowsA) {
    for (const b of rowsA) {
      termAA += kernel(a, b);
    }
  }
  termAA /= rowsA.length * rowsA.length;
  let termBB = 0;
  for (const a of rowsB) {
    for (const b of rowsB) {
      termBB += kernel(a, b);
    }
  }
  termBB /= rowsB.length * rowsB.length;
  let termAB = 0;
  for (const a of rowsA) {
    for (const b of rowsB) {
      termAB += kernel(a, b);
    }
  }
  termAB /= rowsA.length * rowsB.length;
  return Math.max(termAA + termBB - 2 * termAB, 0);
}
export function precisionRecallKnn(realRows, fakeRows, k = 3) {
  const radii = (rows) => rows.map((row, index) => {
    const distances = rows
      .map((other, otherIndex) => (otherIndex === index ? Infinity : euclideanDistance(row, other)))
      .sort((a, b) => a - b);
    return distances[Math.min(k - 1, distances.length - 1)];
  });
  const realRadii = radii(realRows);
  const fakeRadii = radii(fakeRows);
  let precisionHits = 0;
  for (const fake of fakeRows) {
    let inside = false;
    for (let i = 0; i < realRows.length; i++) {
      if (euclideanDistance(fake, realRows[i]) <= realRadii[i]) {
        inside = true;
        break;
      }
    }
    if (inside) {
      precisionHits += 1;
    }
  }
  let recallHits = 0;
  for (const real of realRows) {
    let inside = false;
    for (let i = 0; i < fakeRows.length; i++) {
      if (euclideanDistance(real, fakeRows[i]) <= fakeRadii[i]) {
        inside = true;
        break;
      }
    }
    if (inside) {
      recallHits += 1;
    }
  }
  return {
    precision: precisionHits / fakeRows.length,
    recall: recallHits / realRows.length,
  };
}
export function diversityScore(rows) {
  if (rows.length < 2) {
    return 0;
  }
  let total = 0;
  let count = 0;
  for (let i = 0; i < rows.length; i++) {
    for (let j = i + 1; j < rows.length; j++) {
      total += euclideanDistance(rows[i], rows[j]);
      count += 1;
    }
  }
  return total / count;
}
export function nearestNeighborStats(realRows, fakeRows) {
  const distances = fakeRows.map((fake) => {
    let best = Infinity;
    for (const real of realRows) {
      best = Math.min(best, euclideanDistance(fake, real));
    }
    return best;
  });
  distances.sort((a, b) => a - b);
  const mean = distances.reduce((sum, value) => sum + value, 0) / distances.length;
  return {
    mean,
    median: distances[Math.floor(distances.length / 2)],
    min: distances[0],
    max: distances[distances.length - 1],
  };
}
export function mseArrays(a, b) {
  let total = 0;
  for (let i = 0; i < a.length; i++) {
    total += (a[i] - b[i]) ** 2;
  }
  return total / a.length;
}
export function maeArrays(a, b) {
  let total = 0;
  for (let i = 0; i < a.length; i++) {
    total += Math.abs(a[i] - b[i]);
  }
  return total / a.length;
}
export function psnr(a, b, maxValue = 2) {
  const mse = mseArrays(a, b);
  if (mse === 0) {
    return Infinity;
  }
  return 10 * Math.log10((maxValue * maxValue) / mse);
}
export function ssimLite(a, b, dataRange = 2) {
  const meanA = a.reduce((sum, value) => sum + value, 0) / a.length;
  const meanB = b.reduce((sum, value) => sum + value, 0) / b.length;
  let varA = 0;
  let varB = 0;
  let covariance = 0;
  for (let i = 0; i < a.length; i++) {
    varA += (a[i] - meanA) ** 2;
    varB += (b[i] - meanB) ** 2;
    covariance += (a[i] - meanA) * (b[i] - meanB);
  }
  varA /= a.length;
  varB /= b.length;
  covariance /= a.length;
  const c1 = (0.01 * dataRange) ** 2;
  const c2 = (0.03 * dataRange) ** 2;
  const numerator = (2 * meanA * meanB + c1) * (2 * covariance + c2);
  const denominator = (meanA ** 2 + meanB ** 2 + c1) * (varA + varB + c2);
  return numerator / denominator;
}
export function sampleStats(flat, batchSize, dim) {
  const rows = rowsFromFlat(flat, batchSize, dim);
  const mean = meanVector(rows);
  let meanMagnitude = 0;
  for (const value of mean) {
    meanMagnitude += value * value;
  }
  let totalVariance = 0;
  for (const row of rows) {
    for (let j = 0; j < dim; j++) {
      totalVariance += (row[j] - mean[j]) ** 2;
    }
  }
  totalVariance /= rows.length * dim;
  let min = Infinity;
  let max = -Infinity;
  for (const value of flat) {
    min = Math.min(min, value);
    max = Math.max(max, value);
  }
  return {
    mean: Array.from(mean),
    meanMagnitude: Math.sqrt(meanMagnitude),
    variance: totalVariance,
    std: Math.sqrt(totalVariance),
    min,
    max,
    diversity: diversityScore(rows),
  };
}
export function modeCoverage(rows, centers, radius) {
  const covered = new Array(centers.length).fill(false);
  const assignments = new Int32Array(rows.length);
  for (let i = 0; i < rows.length; i++) {
    let bestIndex = 0;
    let bestDistance = Infinity;
    for (let c = 0; c < centers.length; c++) {
      const distance = euclideanDistance(rows[i], centers[c]);
      if (distance < bestDistance) {
        bestDistance = distance;
        bestIndex = c;
      }
    }
    assignments[i] = bestIndex;
    if (bestDistance <= radius) {
      covered[bestIndex] = true;
    }
  }
  const coveredCount = covered.filter(Boolean).length;
  return { coverage: coveredCount / centers.length, covered, assignments };
}
export function histogram(values, bins = 10, min = -1, max = 1) {
  const counts = new Int32Array(bins);
  for (const value of values) {
    const fraction = (value - min) / (max - min);
    const index = Math.min(bins - 1, Math.max(0, Math.floor(fraction * bins)));
    counts[index] += 1;
  }
  return counts;
}
export function energyDistance(rowsA, rowsB) {
  const meanDistance = (rowsX, rowsY) => {
    let total = 0;
    for (const x of rowsX) {
      for (const y of rowsY) {
        total += euclideanDistance(x, y);
      }
    }
    return total / (rowsX.length * rowsY.length);
  };
  return 2 * meanDistance(rowsA, rowsB) - meanDistance(rowsA, rowsA) - meanDistance(rowsB, rowsB);
}
export function evaluateSamples(realFlat, fakeFlat, batchReal, batchFake, dim, options = {}) {
  const realRows = rowsFromFlat(realFlat, batchReal, dim);
  const fakeRows = rowsFromFlat(fakeFlat, batchFake, dim);
  const precisionRecall = precisionRecallKnn(
    realRows.slice(0, Math.min(realRows.length, 64)),
    fakeRows.slice(0, Math.min(fakeRows.length, 64)),
    options.k ?? 3,
  );
  return {
    fidLike: fidLike(realFlat, fakeFlat, batchReal, batchFake, dim, options),
    mmd: mmdRbf(realRows.slice(0, 64), fakeRows.slice(0, 64)),
    precision: precisionRecall.precision,
    recall: precisionRecall.recall,
    diversity: diversityScore(fakeRows),
    nearestNeighbor: nearestNeighborStats(realRows, fakeRows),
    fakeStats: sampleStats(fakeFlat, batchFake, dim),
    realStats: sampleStats(realFlat, batchReal, dim),
  };
}
