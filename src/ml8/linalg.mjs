export function zeros(rows, cols) {
  const out = [];
  for (let i = 0; i < rows; i++) {
    out.push(new Float64Array(cols));
  }
  return out;
}
export function zerosLike(matrix) {
  return matrix.map((row) => new Float64Array(row.length));
}
export function cloneMatrix(matrix) {
  return matrix.map((row) => Float64Array.from(row));
}
export function identity(n) {
  const out = zeros(n, n);
  for (let i = 0; i < n; i++) {
    out[i][i] = 1;
  }
  return out;
}
export function dot(a, b) {
  if (a.length !== b.length) {
    throw new RangeError('dot length mismatch');
  }
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    sum += a[i] * b[i];
  }
  return sum;
}
export function norm(a) {
  return Math.sqrt(dot(a, a));
}
export function addVec(a, b) {
  if (a.length !== b.length) {
    throw new RangeError('addVec length mismatch');
  }
  const out = new Float64Array(a.length);
  for (let i = 0; i < a.length; i++) {
    out[i] = a[i] + b[i];
  }
  return out;
}
export function subVec(a, b) {
  if (a.length !== b.length) {
    throw new RangeError('subVec length mismatch');
  }
  const out = new Float64Array(a.length);
  for (let i = 0; i < a.length; i++) {
    out[i] = a[i] - b[i];
  }
  return out;
}
export function scaleVec(a, factor) {
  const out = new Float64Array(a.length);
  for (let i = 0; i < a.length; i++) {
    out[i] = a[i] * factor;
  }
  return out;
}
export function matVec(matrix, vec) {
  const out = new Float64Array(matrix.length);
  for (let i = 0; i < matrix.length; i++) {
    if (matrix[i].length !== vec.length) {
      throw new RangeError('matVec dimension mismatch');
    }
    out[i] = dot(matrix[i], vec);
  }
  return out;
}
export function matVecAdd(matrix, vec, bias) {
  const out = matVec(matrix, vec);
  if (bias.length !== out.length) {
    throw new RangeError('bias length mismatch');
  }
  for (let i = 0; i < out.length; i++) {
    out[i] += bias[i];
  }
  return out;
}
export function transpose(matrix) {
  if (matrix.length === 0) {
    return [];
  }
  const rows = matrix.length;
  const cols = matrix[0].length;
  const out = zeros(cols, rows);
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < cols; j++) {
      out[j][i] = matrix[i][j];
    }
  }
  return out;
}
export function matMul(a, b) {
  if (a.length === 0 || b.length === 0) {
    throw new RangeError('matMul requires non-empty matrices');
  }
  const rows = a.length;
  const inner = a[0].length;
  const cols = b[0].length;
  if (b.length !== inner) {
    throw new RangeError('matMul dimension mismatch');
  }
  const out = zeros(rows, cols);
  for (let i = 0; i < rows; i++) {
    for (let k = 0; k < inner; k++) {
      const aik = a[i][k];
      if (aik === 0) {
        continue;
      }
      for (let j = 0; j < cols; j++) {
        out[i][j] += aik * b[k][j];
      }
    }
  }
  return out;
}
export function outer(a, b) {
  const out = zeros(a.length, b.length);
  for (let i = 0; i < a.length; i++) {
    for (let j = 0; j < b.length; j++) {
      out[i][j] = a[i] * b[j];
    }
  }
  return out;
}
export function addInPlace(target, source, scale = 1) {
  if (target.length !== source.length) {
    throw new RangeError('addInPlace length mismatch');
  }
  for (let i = 0; i < target.length; i++) {
    target[i] += scale * source[i];
  }
  return target;
}
export function addMatrixInPlace(target, source, scale = 1) {
  if (target.length !== source.length) {
    throw new RangeError('addMatrixInPlace row mismatch');
  }
  for (let i = 0; i < target.length; i++) {
    addInPlace(target[i], source[i], scale);
  }
  return target;
}
export function meanVec(vectors) {
  if (vectors.length === 0) {
    throw new RangeError('meanVec requires vectors');
  }
  const dim = vectors[0].length;
  const out = new Float64Array(dim);
  for (const vec of vectors) {
    if (vec.length !== dim) {
      throw new RangeError('meanVec dimension mismatch');
    }
    addInPlace(out, vec);
  }
  for (let i = 0; i < dim; i++) {
    out[i] /= vectors.length;
  }
  return out;
}
export function varianceVec(vectors, mean = null) {
  if (vectors.length === 0) {
    throw new RangeError('varianceVec requires vectors');
  }
  const mu = mean === null ? meanVec(vectors) : mean;
  const dim = mu.length;
  const out = new Float64Array(dim);
  for (const vec of vectors) {
    for (let i = 0; i < dim; i++) {
      const diff = vec[i] - mu[i];
      out[i] += diff * diff;
    }
  }
  for (let i = 0; i < dim; i++) {
    out[i] /= vectors.length;
  }
  return out;
}
export function covarianceMatrix(vectors, mean = null) {
  if (vectors.length === 0) {
    throw new RangeError('covarianceMatrix requires vectors');
  }
  const mu = mean === null ? meanVec(vectors) : mean;
  const dim = mu.length;
  const out = zeros(dim, dim);
  for (const vec of vectors) {
    const diff = subVec(vec, mu);
    for (let i = 0; i < dim; i++) {
      for (let j = 0; j < dim; j++) {
        out[i][j] += diff[i] * diff[j];
      }
    }
  }
  for (let i = 0; i < dim; i++) {
    for (let j = 0; j < dim; j++) {
      out[i][j] /= vectors.length;
    }
  }
  return out;
}
export function softmax(logits) {
  if (logits.length === 0) {
    throw new RangeError('softmax requires logits');
  }
  let max = -Infinity;
  for (const value of logits) {
    if (value > max) {
      max = value;
    }
  }
  const out = new Float64Array(logits.length);
  let sum = 0;
  for (let i = 0; i < logits.length; i++) {
    out[i] = Math.exp(logits[i] - max);
    sum += out[i];
  }
  for (let i = 0; i < out.length; i++) {
    out[i] /= sum;
  }
  return out;
}
export function logSoftmax(logits) {
  let max = -Infinity;
  for (const value of logits) {
    if (value > max) {
      max = value;
    }
  }
  let sum = 0;
  for (const value of logits) {
    sum += Math.exp(value - max);
  }
  const logSum = max + Math.log(sum);
  const out = new Float64Array(logits.length);
  for (let i = 0; i < logits.length; i++) {
    out[i] = logits[i] - logSum;
  }
  return out;
}
export function logSumExp(values) {
  let max = -Infinity;
  for (const value of values) {
    if (value > max) {
      max = value;
    }
  }
  if (max === -Infinity) {
    return -Infinity;
  }
  let sum = 0;
  for (const value of values) {
    sum += Math.exp(value - max);
  }
  return max + Math.log(sum);
}
export function sigmoid(x) {
  if (x >= 0) {
    return 1 / (1 + Math.exp(-x));
  }
  const e = Math.exp(x);
  return e / (1 + e);
}
export function argmax(values) {
  if (values.length === 0) {
    throw new RangeError('argmax requires values');
  }
  let best = 0;
  for (let i = 1; i < values.length; i++) {
    if (values[i] > values[best]) {
      best = i;
    }
  }
  return best;
}
export function clipVec(values, lo, hi) {
  const out = new Float64Array(values.length);
  for (let i = 0; i < values.length; i++) {
    out[i] = Math.min(hi, Math.max(lo, values[i]));
  }
  return out;
}
export function euclidean(a, b) {
  return norm(subVec(a, b));
}
export function cosineSimilarity(a, b) {
  const denom = norm(a) * norm(b);
  if (denom === 0) {
    return 0;
  }
  return dot(a, b) / denom;
}
export function solveLinearSystem(matrix, rhs) {
  const n = matrix.length;
  if (n === 0 || rhs.length !== n) {
    throw new RangeError('solveLinearSystem dimension mismatch');
  }
  const aug = matrix.map((row, i) => {
    const copy = Array.from(row);
    copy.push(rhs[i]);
    return copy;
  });
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let row = col + 1; row < n; row++) {
      if (Math.abs(aug[row][col]) > Math.abs(aug[pivot][col])) {
        pivot = row;
      }
    }
    if (Math.abs(aug[pivot][col]) < 1e-12) {
      throw new RangeError('singular matrix');
    }
    if (pivot !== col) {
      const tmp = aug[col];
      aug[col] = aug[pivot];
      aug[pivot] = tmp;
    }
    const pivotValue = aug[col][col];
    for (let j = col; j <= n; j++) {
      aug[col][j] /= pivotValue;
    }
    for (let row = 0; row < n; row++) {
      if (row === col) {
        continue;
      }
      const factor = aug[row][col];
      if (factor === 0) {
        continue;
      }
      for (let j = col; j <= n; j++) {
        aug[row][j] -= factor * aug[col][j];
      }
    }
  }
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    out[i] = aug[i][n];
  }
  return out;
}
export function cholesky(matrix) {
  const n = matrix.length;
  const out = zeros(n, n);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let sum = matrix[i][j];
      for (let k = 0; k < j; k++) {
        sum -= out[i][k] * out[j][k];
      }
      if (i === j) {
        if (sum <= 0) {
          throw new RangeError('matrix is not positive definite');
        }
        out[i][j] = Math.sqrt(sum);
      } else {
        out[i][j] = sum / out[j][j];
      }
    }
  }
  return out;
}
