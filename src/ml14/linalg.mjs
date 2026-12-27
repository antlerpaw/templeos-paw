export function assertVector(vector, name = "vector") {
  if (!Array.isArray(vector) && !ArrayBuffer.isView(vector)) {
    throw new TypeError(`${name} must be an array`);
  }
  for (let i = 0; i < vector.length; i++) {
    if (!Number.isFinite(vector[i])) {
      throw new TypeError(`${name}[${i}] must be finite`);
    }
  }
  return vector;
}
export function zeros(length) {
  return new Array(length).fill(0);
}
export function ones(length) {
  return new Array(length).fill(1);
}
export function dot(a, b) {
  if (a.length !== b.length) {
    throw new RangeError("dot length mismatch");
  }
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    sum += a[i] * b[i];
  }
  return sum;
}
export function normSquared(a) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    sum += a[i] * a[i];
  }
  return sum;
}
export function norm(a) {
  return Math.sqrt(normSquared(a));
}
export function l1Norm(a) {
  let sum = 0;
  for (const value of a) {
    sum += Math.abs(value);
  }
  return sum;
}
export function cosine(a, b) {
  const denom = norm(a) * norm(b);
  if (denom === 0) {
    return 0;
  }
  return dot(a, b) / denom;
}
export function euclidean(a, b) {
  if (a.length !== b.length) {
    throw new RangeError("euclidean length mismatch");
  }
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    const diff = a[i] - b[i];
    sum += diff * diff;
  }
  return Math.sqrt(sum);
}
export function manhattan(a, b) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    sum += Math.abs(a[i] - b[i]);
  }
  return sum;
}
export function chebyshev(a, b) {
  let maxDiff = 0;
  for (let i = 0; i < a.length; i++) {
    maxDiff = Math.max(maxDiff, Math.abs(a[i] - b[i]));
  }
  return maxDiff;
}
export function add(a, b) {
  return a.map((value, i) => value + b[i]);
}
export function sub(a, b) {
  return a.map((value, i) => value - b[i]);
}
export function scale(a, factor) {
  return a.map((value) => value * factor);
}
export function axpy(alpha, x, y) {
  const out = new Array(x.length);
  for (let i = 0; i < x.length; i++) {
    out[i] = alpha * x[i] + y[i];
  }
  return out;
}
export function addInPlace(target, source, factor = 1) {
  for (let i = 0; i < target.length; i++) {
    target[i] += factor * source[i];
  }
  return target;
}
export function hadamard(a, b) {
  return a.map((value, i) => value * b[i]);
}
export function mean(a) {
  if (a.length === 0) {
    return 0;
  }
  let sum = 0;
  for (const value of a) {
    sum += value;
  }
  return sum / a.length;
}
export function variance(a, sample = false) {
  if (a.length === 0) {
    return 0;
  }
  const mu = mean(a);
  let sum = 0;
  for (const value of a) {
    sum += (value - mu) * (value - mu);
  }
  const denom = sample ? Math.max(1, a.length - 1) : a.length;
  return sum / denom;
}
export function stdDev(a, sample = false) {
  return Math.sqrt(variance(a, sample));
}
export function median(a) {
  if (a.length === 0) {
    return 0;
  }
  const sorted = [...a].sort((x, y) => x - y);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return sorted[mid];
  }
  return (sorted[mid - 1] + sorted[mid]) / 2;
}
export function quantile(a, q) {
  if (a.length === 0) {
    return 0;
  }
  const clamped = Math.min(1, Math.max(0, q));
  const sorted = [...a].sort((x, y) => x - y);
  const position = clamped * (sorted.length - 1);
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  if (lower === upper) {
    return sorted[lower];
  }
  const fraction = position - lower;
  return sorted[lower] * (1 - fraction) + sorted[upper] * fraction;
}
export function normalize(a) {
  const length = norm(a);
  if (length === 0) {
    return zeros(a.length);
  }
  return a.map((value) => value / length);
}
export function normalizeInPlace(a) {
  const length = norm(a);
  if (length === 0) {
    return a;
  }
  for (let i = 0; i < a.length; i++) {
    a[i] /= length;
  }
  return a;
}
export function clip(value, min, max) {
  return Math.min(max, Math.max(min, value));
}
export function clipVector(a, min, max) {
  return a.map((value) => clip(value, min, max));
}
export function clipNorm(a, maxNorm) {
  const length = norm(a);
  if (length <= maxNorm || length === 0) {
    return [...a];
  }
  return scale(a, maxNorm / length);
}
export function sigmoid(x) {
  if (x >= 0) {
    return 1 / (1 + Math.exp(-x));
  }
  const expX = Math.exp(x);
  return expX / (1 + expX);
}
export function sigmoidDerivativeFromOutput(y) {
  return y * (1 - y);
}
export function relu(x) {
  return x > 0 ? x : 0;
}
export function leakyRelu(x, alpha = 0.01) {
  return x > 0 ? x : alpha * x;
}
export function elu(x, alpha = 1) {
  return x > 0 ? x : alpha * (Math.exp(x) - 1);
}
export function gelu(x) {
  const inner = Math.sqrt(2 / Math.PI) * (x + 0.044715 * x * x * x);
  return 0.5 * x * (1 + Math.tanh(inner));
}
export function swish(x, beta = 1) {
  return x * sigmoid(beta * x);
}
export function softplus(x) {
  if (x > 30) {
    return x;
  }
  return Math.log1p(Math.exp(x));
}
export function softmax(scores, temperature = 1) {
  if (scores.length === 0) {
    return [];
  }
  const temp = temperature <= 0 ? 1 : temperature;
  const scaled = scores.map((score) => score / temp);
  const maxScore = Math.max(...scaled);
  const exps = scaled.map((score) => Math.exp(score - maxScore));
  const total = exps.reduce((sum, value) => sum + value, 0);
  return exps.map((value) => value / total);
}
export function logSoftmax(scores) {
  const maxScore = Math.max(...scores);
  let sum = 0;
  for (const score of scores) {
    sum += Math.exp(score - maxScore);
  }
  const logDenom = maxScore + Math.log(sum);
  return scores.map((score) => score - logDenom);
}
export function argmax(a) {
  let bestIndex = 0;
  let bestValue = -Infinity;
  for (let i = 0; i < a.length; i++) {
    if (a[i] > bestValue) {
      bestValue = a[i];
      bestIndex = i;
    }
  }
  return bestIndex;
}
export function argmin(a) {
  let bestIndex = 0;
  let bestValue = Infinity;
  for (let i = 0; i < a.length; i++) {
    if (a[i] < bestValue) {
      bestValue = a[i];
      bestIndex = i;
    }
  }
  return bestIndex;
}
export function topKIndices(scores, k, exclude = null) {
  const entries = [];
  for (let i = 0; i < scores.length; i++) {
    if (exclude && exclude.has(i)) {
      continue;
    }
    entries.push({ index: i, score: scores[i] });
  }
  entries.sort((a, b) => b.score - a.score || a.index - b.index);
  return entries.slice(0, k);
}
export function outer(a, b) {
  const matrix = [];
  for (let i = 0; i < a.length; i++) {
    const row = new Array(b.length);
    for (let j = 0; j < b.length; j++) {
      row[j] = a[i] * b[j];
    }
    matrix.push(row);
  }
  return matrix;
}
export function transpose(matrix) {
  if (matrix.length === 0) {
    return [];
  }
  const rows = matrix.length;
  const cols = matrix[0].length;
  const out = [];
  for (let j = 0; j < cols; j++) {
    const row = new Array(rows);
    for (let i = 0; i < rows; i++) {
      row[i] = matrix[i][j];
    }
    out.push(row);
  }
  return out;
}
export function matVec(matrix, vector) {
  const out = new Array(matrix.length);
  for (let i = 0; i < matrix.length; i++) {
    out[i] = dot(matrix[i], vector);
  }
  return out;
}
export function vecMat(vector, matrix) {
  const cols = matrix[0]?.length ?? 0;
  const out = zeros(cols);
  for (let i = 0; i < vector.length; i++) {
    for (let j = 0; j < cols; j++) {
      out[j] += vector[i] * matrix[i][j];
    }
  }
  return out;
}
export function matMat(a, b) {
  const rows = a.length;
  const inner = b.length;
  const cols = b[0]?.length ?? 0;
  const out = [];
  for (let i = 0; i < rows; i++) {
    const row = zeros(cols);
    for (let k = 0; k < inner; k++) {
      const aik = a[i][k];
      if (aik === 0) {
        continue;
      }
      for (let j = 0; j < cols; j++) {
        row[j] += aik * b[k][j];
      }
    }
    out.push(row);
  }
  return out;
}
export function identity(n) {
  const matrix = [];
  for (let i = 0; i < n; i++) {
    const row = zeros(n);
    row[i] = 1;
    matrix.push(row);
  }
  return matrix;
}
export function solveLinear(matrix, rhs) {
  const n = rhs.length;
  const aug = matrix.map((row, i) => [...row, rhs[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let row = col + 1; row < n; row++) {
      if (Math.abs(aug[row][col]) > Math.abs(aug[pivot][col])) {
        pivot = row;
      }
    }
    if (Math.abs(aug[pivot][col]) < 1e-12) {
      aug[col][col] += 1e-8;
      pivot = col;
    }
    if (pivot !== col) {
      const tmp = aug[col];
      aug[col] = aug[pivot];
      aug[pivot] = tmp;
    }
    const pivotValue = aug[col][col];
    for (let row = col + 1; row < n; row++) {
      const factor = aug[row][col] / pivotValue;
      if (factor === 0) {
        continue;
      }
      for (let j = col; j <= n; j++) {
        aug[row][j] -= factor * aug[col][j];
      }
    }
  }
  const solution = zeros(n);
  for (let row = n - 1; row >= 0; row--) {
    let sum = aug[row][n];
    for (let col = row + 1; col < n; col++) {
      sum -= aug[row][col] * solution[col];
    }
    solution[row] = sum / aug[row][row];
  }
  return solution;
}
export function ridgeSolve(matrix, rhs, lambda = 1e-3) {
  const n = rhs.length;
  const regularized = matrix.map((row, i) => {
    const copy = [...row];
    copy[i] += lambda;
    return copy;
  });
  if (regularized.length !== n) {
    throw new RangeError("ridgeSolve requires square matrix");
  }
  return solveLinear(regularized, rhs);
}
export function cholesky(matrix) {
  const n = matrix.length;
  const lower = Array.from({ length: n }, () => zeros(n));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let sum = matrix[i][j];
      for (let k = 0; k < j; k++) {
        sum -= lower[i][k] * lower[j][k];
      }
      if (i === j) {
        lower[i][j] = Math.sqrt(Math.max(sum, 1e-12));
      } else {
        lower[i][j] = sum / lower[j][j];
      }
    }
  }
  return lower;
}
export function powerIteration(matrix, iterations = 100, rng = null) {
  const n = matrix.length;
  let vector = rng ? rng.normalVector(n) : ones(n);
  vector = normalize(vector);
  let eigenvalue = 0;
  for (let iter = 0; iter < iterations; iter++) {
    const next = matVec(matrix, vector);
    eigenvalue = norm(next);
    if (eigenvalue === 0) {
      break;
    }
    vector = scale(next, 1 / eigenvalue);
  }
  return { eigenvalue, eigenvector: vector };
}
export function pearsonCorrelation(a, b) {
  const meanA = mean(a);
  const meanB = mean(b);
  let numerator = 0;
  let denomA = 0;
  let denomB = 0;
  for (let i = 0; i < a.length; i++) {
    const da = a[i] - meanA;
    const db = b[i] - meanB;
    numerator += da * db;
    denomA += da * da;
    denomB += db * db;
  }
  const denom = Math.sqrt(denomA * denomB);
  return denom === 0 ? 0 : numerator / denom;
}
export function ranks(values) {
  const indexed = values.map((value, index) => ({ value, index }));
  indexed.sort((a, b) => a.value - b.value);
  const out = new Array(values.length);
  let i = 0;
  while (i < indexed.length) {
    let j = i;
    while (j + 1 < indexed.length && indexed[j + 1].value === indexed[i].value) {
      j += 1;
    }
    const averageRank = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) {
      out[indexed[k].index] = averageRank;
    }
    i = j + 1;
  }
  return out;
}
export function spearmanCorrelation(a, b) {
  return pearsonCorrelation(ranks(a), ranks(b));
}
export function entropy(probabilities) {
  let sum = 0;
  for (const p of probabilities) {
    if (p > 0) {
      sum -= p * Math.log(p);
    }
  }
  return sum;
}
export function klDivergence(p, q) {
  let sum = 0;
  for (let i = 0; i < p.length; i++) {
    if (p[i] > 0) {
      sum += p[i] * Math.log(p[i] / Math.max(q[i], 1e-12));
    }
  }
  return sum;
}
export function layerNorm(vector, epsilon = 1e-5) {
  const mu = mean(vector);
  const sigma = Math.sqrt(variance(vector) + epsilon);
  return vector.map((value) => (value - mu) / sigma);
}
