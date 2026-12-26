export function clamp(value, low, high) {
  return Math.min(high, Math.max(low, value));
}
export function mean(values) {
  if (!values.length) throw new RangeError('mean of empty');
  let sum = 0;
  for (const value of values) sum += value;
  return sum / values.length;
}
export function variance(values, sample = false) {
  const avg = mean(values);
  let sum = 0;
  for (const value of values) sum += (value - avg) * (value - avg);
  return sum / Math.max(1, values.length - (sample ? 1 : 0));
}
export function stdDev(values, sample = false) {
  return Math.sqrt(variance(values, sample));
}
export function quantile(values, q) {
  if (!values.length) throw new RangeError('quantile of empty');
  const sorted = Array.from(values).sort((a, b) => a - b);
  const pos = clamp(q, 0, 1) * (sorted.length - 1);
  const low = Math.floor(pos);
  const high = Math.ceil(pos);
  if (low === high) return sorted[low];
  return sorted[low] + (sorted[high] - sorted[low]) * (pos - low);
}
export function median(values) {
  return quantile(values, 0.5);
}
export function columnMeans(rows) {
  const cols = rows[0].length;
  const out = new Array(cols).fill(0);
  for (const row of rows) for (let c = 0; c < cols; c++) out[c] += row[c];
  return out.map((value) => value / rows.length);
}
export function columnStds(rows) {
  const means = columnMeans(rows);
  const cols = rows[0].length;
  const out = new Array(cols).fill(0);
  for (const row of rows) {
    for (let c = 0; c < cols; c++) out[c] += (row[c] - means[c]) ** 2;
  }
  return out.map((value) => Math.sqrt(value / rows.length));
}
export function covarianceMatrix(rows, shrinkage = 0) {
  const means = columnMeans(rows);
  const cols = rows[0].length;
  const cov = Array.from({ length: cols }, () => new Array(cols).fill(0));
  for (const row of rows) {
    for (let i = 0; i < cols; i++) {
      for (let j = 0; j < cols; j++) {
        cov[i][j] += (row[i] - means[i]) * (row[j] - means[j]);
      }
    }
  }
  const denom = Math.max(1, rows.length - 1);
  for (let i = 0; i < cols; i++) {
    for (let j = 0; j < cols; j++) cov[i][j] /= denom;
    cov[i][i] += shrinkage;
  }
  return cov;
}
export function matMulRaw(a, b) {
  const rows = a.length;
  const inner = b.length;
  const cols = b[0].length;
  const out = Array.from({ length: rows }, () => new Array(cols).fill(0));
  for (let i = 0; i < rows; i++) {
    for (let k = 0; k < inner; k++) {
      const value = a[i][k];
      if (value === 0) continue;
      for (let j = 0; j < cols; j++) out[i][j] += value * b[k][j];
    }
  }
  return out;
}
export function transposeRaw(matrix) {
  return matrix[0].map((_, col) => matrix.map((row) => row[col]));
}
export function identityMatrix(n, scale = 1) {
  return Array.from({ length: n }, (_, i) => {
    return Array.from({ length: n }, (_, j) => (i === j ? scale : 0));
  });
}
export function trace(matrix) {
  let sum = 0;
  for (let i = 0; i < matrix.length; i++) sum += matrix[i][i];
  return sum;
}
export function symmetrize(matrix) {
  const n = matrix.length;
  const out = matrix.map((row) => [...row]);
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const value = 0.5 * (matrix[i][j] + matrix[j][i]);
      out[i][j] = value;
      out[j][i] = value;
    }
  }
  return out;
}
export function jacobiEigen(input, maxSweeps = 100, tolerance = 1e-12) {
  const n = input.length;
  const a = symmetrize(input.map((row) => [...row]));
  const vectors = identityMatrix(n);
  for (let sweep = 0; sweep < maxSweeps; sweep++) {
    let off = 0;
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) off += a[i][j] * a[i][j];
    }
    if (Math.sqrt(off) < tolerance) break;
    for (let p = 0; p < n; p++) {
      for (let q = p + 1; q < n; q++) {
        if (Math.abs(a[p][q]) < 1e-15) continue;
        const theta = 0.5 * Math.atan2(2 * a[p][q], a[q][q] - a[p][p]);
        const c = Math.cos(theta);
        const s = Math.sin(theta);
        for (let k = 0; k < n; k++) {
          const akp = a[k][p];
          const akq = a[k][q];
          a[k][p] = c * akp - s * akq;
          a[k][q] = s * akp + c * akq;
        }
        for (let k = 0; k < n; k++) {
          const apk = a[p][k];
          const aqk = a[q][k];
          a[p][k] = c * apk - s * aqk;
          a[q][k] = s * apk + c * aqk;
        }
        for (let k = 0; k < n; k++) {
          const vkp = vectors[k][p];
          const vkq = vectors[k][q];
          vectors[k][p] = c * vkp - s * vkq;
          vectors[k][q] = s * vkp + c * vkq;
        }
      }
    }
  }
  const values = a.map((row, i) => row[i]);
  return { values, vectors };
}
export function matrixSqrtSymmetric(matrix) {
  const { values, vectors } = jacobiEigen(matrix);
  const n = matrix.length;
  const scaled = vectors.map((row) => {
    return row.map((value, col) => value * Math.sqrt(Math.max(values[col], 0)));
  });
  const out = matMulRaw(scaled, transposeRaw(vectors));
  return symmetrize(out).map((row) => row.slice(0, n));
}
export function cholesky(matrix) {
  const n = matrix.length;
  const out = Array.from({ length: n }, () => new Array(n).fill(0));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let sum = matrix[i][j];
      for (let k = 0; k < j; k++) sum -= out[i][k] * out[j][k];
      if (i === j) {
        if (sum <= 0) throw new RangeError('matrix is not positive definite');
        out[i][j] = Math.sqrt(sum);
      } else {
        out[i][j] = sum / out[j][j];
      }
    }
  }
  return out;
}
export function solveLinear(matrix, vector) {
  const n = matrix.length;
  const a = matrix.map((row, i) => [...row, vector[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let row = col + 1; row < n; row++) {
      if (Math.abs(a[row][col]) > Math.abs(a[pivot][col])) pivot = row;
    }
    if (Math.abs(a[pivot][col]) < 1e-14) throw new RangeError('singular matrix');
    const tmp = a[col];
    a[col] = a[pivot];
    a[pivot] = tmp;
    const divisor = a[col][col];
    for (let j = col; j <= n; j++) a[col][j] /= divisor;
    for (let row = 0; row < n; row++) {
      if (row === col) continue;
      const factor = a[row][col];
      for (let j = col; j <= n; j++) a[row][j] -= factor * a[col][j];
    }
  }
  return a.map((row) => row[n]);
}
export function euclidean(a, b) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += (a[i] - b[i]) ** 2;
  return Math.sqrt(sum);
}
export function squaredDistance(a, b) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += (a[i] - b[i]) ** 2;
  return sum;
}
export function dotProduct(a, b) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i];
  return sum;
}
export function cosineSimilarity(a, b) {
  const denom = Math.sqrt(dotProduct(a, a) * dotProduct(b, b));
  return denom === 0 ? 0 : dotProduct(a, b) / denom;
}
export function histogram(values, bins = 10) {
  const low = Math.min(...values);
  const high = Math.max(...values);
  const width = high === low ? 1 : (high - low) / bins;
  const counts = new Array(bins).fill(0);
  for (const value of values) {
    const index = Math.min(bins - 1, Math.floor((value - low) / width));
    counts[index] += 1;
  }
  return counts.map((count, i) => {
    return { low: low + i * width, high: low + (i + 1) * width, count };
  });
}
export function asciiRender8x8(flat, threshold = 0) {
  if (flat.length !== 64) throw new RangeError('asciiRender8x8 needs 64 values');
  const chars = ' .:-=+*#%@';
  const lines = [];
  for (let r = 0; r < 8; r++) {
    let line = '';
    for (let c = 0; c < 8; c++) {
      const value = clamp((flat[r * 8 + c] + 1) / 2, 0, 1);
      line += chars[Math.min(chars.length - 1, Math.floor(value * chars.length))];
      line += flat[r * 8 + c] > threshold ? '' : '';
    }
    lines.push(line);
  }
  return lines.join('\n');
}
export function formatNumber(value, digits = 4) {
  if (!Number.isFinite(value)) return String(value);
  return Number(value.toFixed(digits)).toString();
}
export function movingAverage(values, window = 5) {
  const out = [];
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= window) sum -= values[i - window];
    out.push(sum / Math.min(i + 1, window));
  }
  return out;
}
export function assertFiniteRows(rows, label = 'rows') {
  for (const row of rows) {
    for (const value of row) {
      if (!Number.isFinite(value)) throw new RangeError(`${label} contains non-finite value`);
    }
  }
  return rows;
}
export function oneHotRow(label, classes, smoothing = 0) {
  if (label < 0 || label >= classes) throw new RangeError('label out of range');
  const off = smoothing / Math.max(1, classes - 1);
  const row = new Array(classes).fill(off);
  row[label] = 1 - smoothing;
  return row;
}
export function argmax(values) {
  let best = 0;
  for (let i = 1; i < values.length; i++) if (values[i] > values[best]) best = i;
  return best;
}
