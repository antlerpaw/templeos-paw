export function validateDataset(data, name = "data") {
  if (!Array.isArray(data) || data.length === 0) throw new TypeError(`${name} must be a non-empty array of rows`);
  if (!Array.isArray(data[0]) || data[0].length === 0) throw new TypeError(`${name} rows must be non-empty arrays`);
  const dimension = data[0].length;
  for (let i = 0; i < data.length; i++) {
    if (!Array.isArray(data[i]) || data[i].length !== dimension) throw new TypeError(`${name} must be rectangular`);
    for (let j = 0; j < dimension; j++) {
      if (!Number.isFinite(data[i][j])) throw new TypeError(`${name}[${i}][${j}] must be finite`);
    }
  }
  return { n: data.length, dimension };
}
export function cloneMatrix(matrix) {
  return matrix.map((row) => Array.from(row));
}
export function zeros(rows, cols) {
  return Array.from({ length: rows }, () => new Array(cols).fill(0));
}
export function identity(size) {
  const matrix = zeros(size, size);
  for (let i = 0; i < size; i++) matrix[i][i] = 1;
  return matrix;
}
export function transpose(matrix) {
  validateDataset(matrix, "matrix");
  return matrix[0].map((_, col) => matrix.map((row) => row[col]));
}
export function dot(a, b) {
  assertSameLength(a, b);
  let total = 0;
  for (let i = 0; i < a.length; i++) total += a[i] * b[i];
  return total;
}
export function norm(vector) {
  return Math.sqrt(dot(vector, vector));
}
export function normalizeVector(vector) {
  const length = norm(vector);
  if (length === 0) return Array.from(vector);
  return vector.map((value) => value / length);
}
export function addVectors(a, b) {
  assertSameLength(a, b);
  return a.map((value, index) => value + b[index]);
}
export function subtractVectors(a, b) {
  assertSameLength(a, b);
  return a.map((value, index) => value - b[index]);
}
export function scaleVector(vector, factor) {
  return vector.map((value) => value * factor);
}
export function assertSameLength(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) throw new TypeError("vectors must have equal length");
}
export function squaredEuclidean(a, b) {
  assertSameLength(a, b);
  let total = 0;
  for (let i = 0; i < a.length; i++) {
    const diff = a[i] - b[i];
    total += diff * diff;
  }
  return total;
}
export function euclidean(a, b) {
  return Math.sqrt(squaredEuclidean(a, b));
}
export function manhattan(a, b) {
  assertSameLength(a, b);
  let total = 0;
  for (let i = 0; i < a.length; i++) total += Math.abs(a[i] - b[i]);
  return total;
}
export function chebyshev(a, b) {
  assertSameLength(a, b);
  let maximum = 0;
  for (let i = 0; i < a.length; i++) maximum = Math.max(maximum, Math.abs(a[i] - b[i]));
  return maximum;
}
export function minkowski(a, b, p = 2) {
  if (!(p > 0)) throw new RangeError("p must be positive");
  if (p === Infinity) return chebyshev(a, b);
  assertSameLength(a, b);
  let total = 0;
  for (let i = 0; i < a.length; i++) total += Math.pow(Math.abs(a[i] - b[i]), p);
  return Math.pow(total, 1 / p);
}
export function cosineDistance(a, b) {
  const denom = norm(a) * norm(b);
  if (denom === 0) return a.every((v) => v === 0) && b.every((v) => v === 0) ? 0 : 1;
  return 1 - Math.max(-1, Math.min(1, dot(a, b) / denom));
}
export function correlationDistance(a, b) {
  const meanA = mean(a);
  const meanB = mean(b);
  return cosineDistance(a.map((v) => v - meanA), b.map((v) => v - meanB));
}
export function hammingDistance(a, b) {
  assertSameLength(a, b);
  let different = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) different++;
  return different / a.length;
}
export function jaccardDistance(a, b) {
  assertSameLength(a, b);
  let intersection = 0;
  let union = 0;
  for (let i = 0; i < a.length; i++) {
    const av = a[i] !== 0;
    const bv = b[i] !== 0;
    if (av && bv) intersection++;
    if (av || bv) union++;
  }
  return union === 0 ? 0 : 1 - intersection / union;
}
export function canberraDistance(a, b) {
  assertSameLength(a, b);
  let total = 0;
  for (let i = 0; i < a.length; i++) {
    const denom = Math.abs(a[i]) + Math.abs(b[i]);
    if (denom > 0) total += Math.abs(a[i] - b[i]) / denom;
  }
  return total;
}
export function brayCurtisDistance(a, b) {
  assertSameLength(a, b);
  let numerator = 0;
  let denominator = 0;
  for (let i = 0; i < a.length; i++) {
    numerator += Math.abs(a[i] - b[i]);
    denominator += Math.abs(a[i] + b[i]);
  }
  return denominator === 0 ? 0 : numerator / denominator;
}
export function mahalanobisDistance(a, b, inverseCovariance) {
  const diff = subtractVectors(a, b);
  const transformed = matVec(inverseCovariance, diff);
  return Math.sqrt(Math.max(0, dot(diff, transformed)));
}
export function distanceFunction(metric = "euclidean", options = {}) {
  if (typeof metric === "function") return metric;
  switch (metric) {
    case "euclidean": return euclidean;
    case "sqeuclidean": return squaredEuclidean;
    case "manhattan": return manhattan;
    case "chebyshev": return chebyshev;
    case "minkowski": return (a, b) => minkowski(a, b, options.p ?? 2);
    case "cosine": return cosineDistance;
    case "correlation": return correlationDistance;
    case "hamming": return hammingDistance;
    case "jaccard": return jaccardDistance;
    case "canberra": return canberraDistance;
    case "braycurtis": return brayCurtisDistance;
    case "mahalanobis": return (a, b) => mahalanobisDistance(a, b, options.inverseCovariance);
    default: throw new RangeError(`unknown metric: ${metric}`);
  }
}
export function pairwiseDistances(data, other = null, metric = "euclidean", options = {}) {
  validateDataset(data);
  const right = other ?? data;
  validateDataset(right, "other");
  const distance = distanceFunction(metric, options);
  const matrix = zeros(data.length, right.length);
  for (let i = 0; i < data.length; i++) {
    for (let j = 0; j < right.length; j++) {
      if (other === null && j < i) matrix[i][j] = matrix[j][i];
      else if (other === null && i === j) matrix[i][j] = 0;
      else matrix[i][j] = distance(data[i], right[j]);
    }
  }
  return matrix;
}
export function mean(values) {
  if (values.length === 0) throw new TypeError("mean of empty array");
  return values.reduce((a, b) => a + b, 0) / values.length;
}
export function variance(values, sample = false) {
  const center = mean(values);
  const divisor = sample ? Math.max(1, values.length - 1) : values.length;
  return values.reduce((sum, value) => sum + (value - center) ** 2, 0) / divisor;
}
export function std(values, sample = false) {
  return Math.sqrt(variance(values, sample));
}
export function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}
export function quantile(values, q) {
  if (q < 0 || q > 1) throw new RangeError("q must be in [0,1]");
  const sorted = [...values].sort((a, b) => a - b);
  const position = (sorted.length - 1) * q;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  if (lower === upper) return sorted[lower];
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower);
}
export function columnMeans(data) {
  validateDataset(data);
  const means = new Array(data[0].length).fill(0);
  for (const row of data) for (let j = 0; j < row.length; j++) means[j] += row[j] / data.length;
  return means;
}
export function columnStds(data, sample = false) {
  validateDataset(data);
  const means = columnMeans(data);
  const divisor = sample ? Math.max(1, data.length - 1) : data.length;
  const result = new Array(data[0].length).fill(0);
  for (const row of data) for (let j = 0; j < row.length; j++) result[j] += (row[j] - means[j]) ** 2 / divisor;
  return result.map((value) => Math.sqrt(value));
}
export function centerData(data, means = columnMeans(data)) {
  return data.map((row) => row.map((value, j) => value - means[j]));
}
export class StandardScaler {
  fit(data) {
    validateDataset(data);
    this.mean_ = columnMeans(data);
    this.scale_ = columnStds(data).map((value) => (value === 0 ? 1 : value));
    this.nFeatures_ = data[0].length;
    return this;
  }
  transform(data) {
    this.assertFitted();
    return data.map((row) => row.map((value, j) => (value - this.mean_[j]) / this.scale_[j]));
  }
  fitTransform(data) {
    return this.fit(data).transform(data);
  }
  inverseTransform(data) {
    this.assertFitted();
    return data.map((row) => row.map((value, j) => value * this.scale_[j] + this.mean_[j]));
  }
  assertFitted() {
    if (!this.mean_) throw new Error("StandardScaler is not fitted");
  }
  toJSON() {
    return { type: "StandardScaler", mean: this.mean_, scale: this.scale_ };
  }
  static fromJSON(json) {
    const scaler = new StandardScaler();
    scaler.mean_ = [...json.mean];
    scaler.scale_ = [...json.scale];
    scaler.nFeatures_ = json.mean.length;
    return scaler;
  }
}
export class MinMaxScaler {
  constructor(range = [0, 1]) {
    this.range = range;
  }
  fit(data) {
    validateDataset(data);
    this.min_ = data[0].map((_, j) => Math.min(...data.map((row) => row[j])));
    this.max_ = data[0].map((_, j) => Math.max(...data.map((row) => row[j])));
    return this;
  }
  transform(data) {
    const [low, high] = this.range;
    return data.map((row) => row.map((value, j) => {
      const span = this.max_[j] - this.min_[j];
      return span === 0 ? low : low + ((value - this.min_[j]) / span) * (high - low);
    }));
  }
  fitTransform(data) {
    return this.fit(data).transform(data);
  }
  inverseTransform(data) {
    const [low, high] = this.range;
    return data.map((row) => row.map((value, j) => this.min_[j] + ((value - low) / (high - low)) * (this.max_[j] - this.min_[j])));
  }
}
export class RobustScaler {
  fit(data) {
    validateDataset(data);
    this.center_ = data[0].map((_, j) => median(data.map((row) => row[j])));
    this.scale_ = data[0].map((_, j) => {
      const column = data.map((row) => row[j]);
      const iqr = quantile(column, 0.75) - quantile(column, 0.25);
      return iqr === 0 ? 1 : iqr;
    });
    return this;
  }
  transform(data) {
    return data.map((row) => row.map((value, j) => (value - this.center_[j]) / this.scale_[j]));
  }
  fitTransform(data) {
    return this.fit(data).transform(data);
  }
}
export function normalizeRows(data, normType = "l2") {
  validateDataset(data);
  return data.map((row) => {
    let length;
    if (normType === "l1") length = row.reduce((sum, value) => sum + Math.abs(value), 0);
    else if (normType === "max") length = Math.max(...row.map(Math.abs));
    else length = norm(row);
    return length === 0 ? [...row] : row.map((value) => value / length);
  });
}
export function covarianceMatrix(data, sample = false) {
  validateDataset(data);
  const means = columnMeans(data);
  const dimension = data[0].length;
  const divisor = sample ? Math.max(1, data.length - 1) : data.length;
  const matrix = zeros(dimension, dimension);
  for (const row of data) {
    for (let i = 0; i < dimension; i++) {
      for (let j = 0; j < dimension; j++) matrix[i][j] += ((row[i] - means[i]) * (row[j] - means[j])) / divisor;
    }
  }
  return matrix;
}
export function correlationMatrix(data) {
  const covariance = covarianceMatrix(data);
  return covariance.map((row, i) => row.map((value, j) => {
    const denom = Math.sqrt(covariance[i][i] * covariance[j][j]);
    return denom === 0 ? (i === j ? 1 : 0) : value / denom;
  }));
}
export function matVec(matrix, vector) {
  return matrix.map((row) => dot(row, vector));
}
export function matMul(a, b) {
  validateDataset(a, "a");
  validateDataset(b, "b");
  if (a[0].length !== b.length) throw new TypeError("matrix dimensions do not align");
  const result = zeros(a.length, b[0].length);
  for (let i = 0; i < a.length; i++) {
    for (let k = 0; k < b.length; k++) {
      const aik = a[i][k];
      if (aik === 0) continue;
      for (let j = 0; j < b[0].length; j++) result[i][j] += aik * b[k][j];
    }
  }
  return result;
}
export function addMatrices(a, b) {
  return a.map((row, i) => row.map((value, j) => value + b[i][j]));
}
export function scaleMatrix(matrix, factor) {
  return matrix.map((row) => row.map((value) => value * factor));
}
export function trace(matrix) {
  let total = 0;
  for (let i = 0; i < matrix.length; i++) total += matrix[i][i];
  return total;
}
export function frobeniusNorm(matrix) {
  let total = 0;
  for (const row of matrix) for (const value of row) total += value * value;
  return Math.sqrt(total);
}
export function cholesky(matrix, jitter = 0) {
  const size = matrix.length;
  const lower = zeros(size, size);
  for (let i = 0; i < size; i++) {
    for (let j = 0; j <= i; j++) {
      let sum = matrix[i][j] + (i === j ? jitter : 0);
      for (let k = 0; k < j; k++) sum -= lower[i][k] * lower[j][k];
      if (i === j) {
        if (sum <= 0) throw new Error("matrix is not positive definite");
        lower[i][j] = Math.sqrt(sum);
      } else lower[i][j] = sum / lower[j][j];
    }
  }
  return lower;
}
export function choleskyWithJitter(matrix, initialJitter = 1e-9) {
  let jitter = initialJitter;
  for (let attempt = 0; attempt < 12; attempt++) {
    try {
      return { lower: cholesky(matrix, jitter), jitter };
    } catch {
      jitter = jitter === 0 ? 1e-12 : jitter * 10;
    }
  }
  throw new Error("Cholesky failed even with jitter");
}
export function solveLinear(matrix, vector) {
  const size = matrix.length;
  const augmented = matrix.map((row, i) => [...row, vector[i]]);
  for (let col = 0; col < size; col++) {
    let pivot = col;
    for (let row = col + 1; row < size; row++) if (Math.abs(augmented[row][col]) > Math.abs(augmented[pivot][col])) pivot = row;
    if (Math.abs(augmented[pivot][col]) < 1e-14) throw new Error("singular matrix");
    [augmented[col], augmented[pivot]] = [augmented[pivot], augmented[col]];
    const divisor = augmented[col][col];
    for (let j = col; j <= size; j++) augmented[col][j] /= divisor;
    for (let row = 0; row < size; row++) {
      if (row === col) continue;
      const factor = augmented[row][col];
      for (let j = col; j <= size; j++) augmented[row][j] -= factor * augmented[col][j];
    }
  }
  return augmented.map((row) => row[size]);
}
export function invertMatrix(matrix) {
  const size = matrix.length;
  const columns = [];
  for (let i = 0; i < size; i++) {
    const unit = new Array(size).fill(0);
    unit[i] = 1;
    columns.push(solveLinear(matrix, unit));
  }
  return transpose(columns);
}
export function determinant(matrix) {
  const size = matrix.length;
  const copy = cloneMatrix(matrix);
  let det = 1;
  for (let col = 0; col < size; col++) {
    let pivot = col;
    for (let row = col + 1; row < size; row++) if (Math.abs(copy[row][col]) > Math.abs(copy[pivot][col])) pivot = row;
    if (Math.abs(copy[pivot][col]) < 1e-15) return 0;
    if (pivot !== col) {
      [copy[col], copy[pivot]] = [copy[pivot], copy[col]];
      det *= -1;
    }
    det *= copy[col][col];
    for (let row = col + 1; row < size; row++) {
      const factor = copy[row][col] / copy[col][col];
      for (let j = col; j < size; j++) copy[row][j] -= factor * copy[col][j];
    }
  }
  return det;
}
export function logDeterminantSPD(matrix) {
  const { lower } = choleskyWithJitter(matrix);
  let total = 0;
  for (let i = 0; i < lower.length; i++) total += Math.log(lower[i][i]);
  return 2 * total;
}
export function jacobiEigen(symmetric, maxSweeps = 100, tolerance = 1e-12) {
  const size = symmetric.length;
  const a = cloneMatrix(symmetric);
  const vectors = identity(size);
  for (let sweep = 0; sweep < maxSweeps; sweep++) {
    let off = 0;
    for (let i = 0; i < size; i++) for (let j = i + 1; j < size; j++) off += a[i][j] * a[i][j];
    if (Math.sqrt(off) < tolerance) break;
    for (let p = 0; p < size; p++) {
      for (let q = p + 1; q < size; q++) {
        if (Math.abs(a[p][q]) < 1e-15) continue;
        const theta = 0.5 * Math.atan2(2 * a[p][q], a[q][q] - a[p][p]);
        const c = Math.cos(theta);
        const s = Math.sin(theta);
        for (let k = 0; k < size; k++) {
          const akp = a[k][p];
          const akq = a[k][q];
          a[k][p] = c * akp - s * akq;
          a[k][q] = s * akp + c * akq;
        }
        for (let k = 0; k < size; k++) {
          const apk = a[p][k];
          const aqk = a[q][k];
          a[p][k] = c * apk - s * aqk;
          a[q][k] = s * apk + c * aqk;
        }
        for (let k = 0; k < size; k++) {
          const vkp = vectors[k][p];
          const vkq = vectors[k][q];
          vectors[k][p] = c * vkp - s * vkq;
          vectors[k][q] = s * vkp + c * vkq;
        }
      }
    }
  }
  const pairs = Array.from({ length: size }, (_, i) => ({
    value: a[i][i],
    vector: vectors.map((row) => row[i]),
  }));
  pairs.sort((x, y) => y.value - x.value);
  return { values: pairs.map((pair) => pair.value), vectors: pairs.map((pair) => normalizeVector(pair.vector)) };
}
export function powerIteration(matrix, iterations = 200, tolerance = 1e-12) {
  const size = matrix.length;
  let vector = normalizeVector(new Array(size).fill(1));
  let previous = 0;
  for (let iteration = 0; iteration < iterations; iteration++) {
    const next = matVec(matrix, vector);
    const length = norm(next);
    if (length === 0) break;
    vector = next.map((value) => value / length);
    const eigenvalue = dot(vector, matVec(matrix, vector));
    if (Math.abs(eigenvalue - previous) < tolerance) return { value: eigenvalue, vector, iterations: iteration + 1 };
    previous = eigenvalue;
  }
  return { value: dot(vector, matVec(matrix, vector)), vector, iterations };
}
export class PCA {
  constructor(nComponents = 2, whiten = false) {
    this.nComponents = nComponents;
    this.whiten = whiten;
  }
  fit(data) {
    validateDataset(data);
    this.mean_ = columnMeans(data);
    const covariance = covarianceMatrix(data);
    const eigen = jacobiEigen(covariance);
    const count = Math.min(this.nComponents, data[0].length);
    this.components_ = eigen.vectors.slice(0, count);
    this.explainedVariance_ = eigen.values.slice(0, count).map((value) => Math.max(0, value));
    const total = eigen.values.reduce((sum, value) => sum + Math.max(0, value), 0);
    this.explainedVarianceRatio_ = this.explainedVariance_.map((value) => (total === 0 ? 0 : value / total));
    return this;
  }
  transform(data) {
    if (!this.components_) throw new Error("PCA is not fitted");
    return data.map((row) => this.components_.map((component, index) => {
      const projection = dot(subtractVectors(row, this.mean_), component);
      return this.whiten ? projection / Math.sqrt(this.explainedVariance_[index] || 1) : projection;
    }));
  }
  fitTransform(data) {
    return this.fit(data).transform(data);
  }
  inverseTransform(projected) {
    return projected.map((row) => {
      const restored = [...this.mean_];
      row.forEach((value, index) => {
        const scaled = this.whiten ? value * Math.sqrt(this.explainedVariance_[index] || 1) : value;
        this.components_[index].forEach((componentValue, j) => {
          restored[j] += scaled * componentValue;
        });
      });
      return restored;
    });
  }
  reconstructionError(data) {
    const restored = this.inverseTransform(this.transform(data));
    let total = 0;
    data.forEach((row, i) => {
      total += squaredEuclidean(row, restored[i]);
    });
    return total / data.length;
  }
}
export function knnIndices(data, k, metric = "euclidean") {
  validateDataset(data);
  const distances = pairwiseDistances(data, null, metric);
  return distances.map((row, i) => row
    .map((distance, j) => ({ distance, j }))
    .filter((entry) => entry.j !== i)
    .sort((a, b) => a.distance - b.distance)
    .slice(0, Math.min(k, data.length - 1)));
}
export function gramMatrix(data, kernel = "linear", gamma = null) {
  validateDataset(data);
  const dimension = data[0].length;
  const effectiveGamma = gamma ?? 1 / dimension;
  const matrix = zeros(data.length, data.length);
  for (let i = 0; i < data.length; i++) {
    for (let j = i; j < data.length; j++) {
      let value;
      if (kernel === "rbf") value = Math.exp(-effectiveGamma * squaredEuclidean(data[i], data[j]));
      else if (kernel === "cosine") value = 1 - cosineDistance(data[i], data[j]);
      else if (kernel === "polynomial") value = Math.pow(effectiveGamma * dot(data[i], data[j]) + 1, 3);
      else value = dot(data[i], data[j]);
      matrix[i][j] = value;
      matrix[j][i] = value;
    }
  }
  return matrix;
}
export function logSumExp(values) {
  const maximum = Math.max(...values);
  if (!Number.isFinite(maximum)) return maximum;
  let total = 0;
  for (const value of values) total += Math.exp(value - maximum);
  return maximum + Math.log(total);
}
export function softmax(values) {
  const maximum = Math.max(...values);
  const exps = values.map((value) => Math.exp(value - maximum));
  const total = exps.reduce((a, b) => a + b, 0);
  return exps.map((value) => value / total);
}
