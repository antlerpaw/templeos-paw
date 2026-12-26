// Quantization: base tables for luma and chroma, JPEG-style quality scaling,
// dead-zone quantizers for inter residuals, and rate-distortion helpers that
// tie the quantization step to a Lagrange multiplier.

export const QUANT_TABLE_SETS = ['jpeg', 'flat', 'detail', 'smooth'];

const JPEG_LUMA_BASE = [
  16, 11, 10, 16, 24, 40, 51, 61,
  12, 12, 14, 19, 26, 58, 60, 55,
  14, 13, 16, 24, 40, 57, 69, 56,
  14, 17, 22, 29, 51, 87, 80, 62,
  18, 22, 37, 56, 68, 109, 103, 77,
  24, 35, 55, 64, 81, 104, 113, 92,
  49, 64, 78, 87, 103, 121, 120, 101,
  72, 92, 95, 98, 112, 100, 103, 99,
];

const JPEG_CHROMA_BASE = [
  17, 18, 24, 47, 99, 99, 99, 99,
  18, 21, 26, 66, 99, 99, 99, 99,
  24, 26, 56, 99, 99, 99, 99, 99,
  47, 66, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99,
];

function buildFlatTable(base) {
  const table = new Array(64);
  for (let v = 0; v < 8; v += 1) {
    for (let u = 0; u < 8; u += 1) {
      table[v * 8 + u] = base + (u + v) * 2;
    }
  }
  return table;
}

function buildDetailTable() {
  const table = new Array(64);
  for (let v = 0; v < 8; v += 1) {
    for (let u = 0; u < 8; u += 1) {
      const frequency = Math.sqrt(u * u + v * v);
      table[v * 8 + u] = Math.round(8 + frequency * 7 + (u * v) / 2);
    }
  }
  return table;
}

function buildSmoothTable() {
  const table = new Array(64);
  for (let v = 0; v < 8; v += 1) {
    for (let u = 0; u < 8; u += 1) {
      const frequency = u + v;
      table[v * 8 + u] = Math.round(12 + frequency * frequency * 3.2);
    }
  }
  return table;
}

const BASE_TABLES = {
  jpeg: { luma: JPEG_LUMA_BASE, chroma: JPEG_CHROMA_BASE },
  flat: { luma: buildFlatTable(16), chroma: buildFlatTable(20) },
  detail: { luma: buildDetailTable(), chroma: buildDetailTable() },
  smooth: { luma: buildSmoothTable(), chroma: buildSmoothTable() },
};

export function quantTableSetId(name) {
  const id = QUANT_TABLE_SETS.indexOf(name);
  if (id < 0) {
    throw new RangeError(`unknown quantization table set: ${name}`);
  }
  return id;
}

export function quantTableSetName(id) {
  const name = QUANT_TABLE_SETS[id];
  if (!name) {
    throw new RangeError(`unknown quantization table set id: ${id}`);
  }
  return name;
}

export function clampQuality(quality) {
  if (!Number.isFinite(quality)) {
    throw new RangeError(`quality must be finite, got ${quality}`);
  }
  return Math.min(100, Math.max(1, Math.round(quality)));
}

export function qualityScaleFactor(quality) {
  const q = clampQuality(quality);
  if (q < 50) {
    return 5000 / q;
  }
  return 200 - q * 2;
}

export function scaleQuantTable(baseTable, quality) {
  const scale = qualityScaleFactor(quality);
  const table = new Int32Array(64);
  for (let i = 0; i < 64; i += 1) {
    const scaled = Math.floor((baseTable[i] * scale + 50) / 100);
    table[i] = Math.min(255, Math.max(1, scaled));
  }
  return table;
}

export function getQuantTable(component, quality, tableSet = 'jpeg') {
  const set = BASE_TABLES[tableSet];
  if (!set) {
    throw new RangeError(`unknown quantization table set: ${tableSet}`);
  }
  const base = component === 'y' || component === 'luma' ? set.luma : set.chroma;
  return scaleQuantTable(base, quality);
}

export function getQuantTables(quality, tableSet = 'jpeg') {
  return {
    y: getQuantTable('y', quality, tableSet),
    cb: getQuantTable('cb', quality, tableSet),
    cr: getQuantTable('cr', quality, tableSet),
  };
}

export function baseQuantTable(component, tableSet = 'jpeg') {
  const set = BASE_TABLES[tableSet];
  if (!set) {
    throw new RangeError(`unknown quantization table set: ${tableSet}`);
  }
  const base = component === 'y' || component === 'luma' ? set.luma : set.chroma;
  return Int32Array.from(base);
}

export function quantizeCoefficient(value, step, deadZone = 0) {
  if (step <= 0) {
    throw new RangeError(`quantization step must be positive, got ${step}`);
  }
  const magnitude = Math.abs(value);
  const threshold = step * (0.5 + deadZone);
  if (magnitude < threshold) {
    return 0;
  }
  const quantized = Math.floor((magnitude - step * deadZone) / step + 0.5);
  return value < 0 ? -quantized : quantized;
}

export function dequantizeCoefficient(quantized, step) {
  return quantized * step;
}

export function quantizeBlock(coefficients, table, options = {}) {
  const deadZone = options.deadZone ?? 0;
  const out = new Int16Array(64);
  for (let i = 0; i < 64; i += 1) {
    out[i] = quantizeCoefficient(coefficients[i], table[i], deadZone);
  }
  return out;
}

export function dequantizeBlock(quantized, table) {
  const out = new Float64Array(64);
  for (let i = 0; i < 64; i += 1) {
    out[i] = quantized[i] * table[i];
  }
  return out;
}

export function quantizeBlockWithRoundingOffset(coefficients, table, offset = 0.5) {
  const out = new Int16Array(64);
  for (let i = 0; i < 64; i += 1) {
    const scaled = coefficients[i] / table[i];
    out[i] = scaled >= 0
      ? Math.floor(scaled + offset)
      : Math.ceil(scaled - offset);
  }
  return out;
}

export function quantizationError(coefficients, quantized, table) {
  let squaredError = 0;
  let maxError = 0;
  for (let i = 0; i < 64; i += 1) {
    const reconstructed = quantized[i] * table[i];
    const error = coefficients[i] - reconstructed;
    squaredError += error * error;
    if (Math.abs(error) > maxError) {
      maxError = Math.abs(error);
    }
  }
  return {
    mse: squaredError / 64,
    rmse: Math.sqrt(squaredError / 64),
    maxError,
    totalSquaredError: squaredError,
  };
}

export function countNonZeroCoefficients(quantized) {
  let count = 0;
  for (let i = 0; i < quantized.length; i += 1) {
    if (quantized[i] !== 0) {
      count += 1;
    }
  }
  return count;
}

export function lastNonZeroIndex(quantized) {
  for (let i = quantized.length - 1; i >= 0; i -= 1) {
    if (quantized[i] !== 0) {
      return i;
    }
  }
  return -1;
}

export function qualityToQp(quality) {
  const q = clampQuality(quality);
  const qp = Math.round(51 * (1 - (q - 1) / 99));
  return Math.min(51, Math.max(0, qp));
}

export function qpToQuality(qp) {
  const clamped = Math.min(51, Math.max(0, qp));
  return clampQuality(1 + (1 - clamped / 51) * 99);
}

export function qpToStep(qp) {
  const clamped = Math.min(51, Math.max(0, qp));
  return 2 ** ((clamped - 4) / 6);
}

export function stepToQp(step) {
  if (step <= 0) {
    throw new RangeError(`step must be positive, got ${step}`);
  }
  return Math.min(51, Math.max(0, Math.round(6 * Math.log2(step) + 4)));
}

export function lambdaForQuality(quality) {
  const qp = qualityToQp(quality);
  return 0.85 * 2 ** ((qp - 12) / 3);
}

export function lambdaForStep(step) {
  return 0.85 * step * step / 16;
}

export function estimateCoefficientBits(quantizedZigzag) {
  let bits = 0;
  let run = 0;
  const dc = quantizedZigzag[0];
  bits += 4 + coefficientCategory(dc);
  for (let i = 1; i < 64; i += 1) {
    if (quantizedZigzag[i] === 0) {
      run += 1;
      continue;
    }
    while (run > 15) {
      bits += 11;
      run -= 16;
    }
    bits += 6 + coefficientCategory(quantizedZigzag[i]) + Math.min(run, 4);
    run = 0;
  }
  if (run > 0) {
    bits += 4;
  }
  return bits;
}

export function coefficientCategory(value) {
  let magnitude = Math.abs(Math.round(value));
  let category = 0;
  while (magnitude > 0) {
    category += 1;
    magnitude >>= 1;
  }
  return category;
}

export function rateDistortionCost(distortion, bits, lambda) {
  return distortion + lambda * bits;
}

export function chooseQualityForTargetBits(samples, targetBitsPerSample) {
  if (samples <= 0 || targetBitsPerSample <= 0) {
    throw new RangeError('samples and targetBitsPerSample must be positive');
  }
  if (targetBitsPerSample >= 2.5) {
    return 95;
  }
  if (targetBitsPerSample >= 1.5) {
    return 88;
  }
  if (targetBitsPerSample >= 1.0) {
    return 80;
  }
  if (targetBitsPerSample >= 0.6) {
    return 70;
  }
  if (targetBitsPerSample >= 0.35) {
    return 58;
  }
  if (targetBitsPerSample >= 0.2) {
    return 45;
  }
  return 32;
}

export function adaptQuality(currentQuality, actualBytes, targetBytes, options = {}) {
  if (actualBytes <= 0 || targetBytes <= 0) {
    return clampQuality(currentQuality);
  }
  const maxStep = options.maxStep ?? 12;
  const ratio = actualBytes / targetBytes;
  const adjustment = Math.round(-Math.log2(ratio) * 14);
  const bounded = Math.min(maxStep, Math.max(-maxStep, adjustment));
  return clampQuality(currentQuality + bounded);
}

export function averageQuantStep(table) {
  let sum = 0;
  for (let i = 0; i < table.length; i += 1) {
    sum += table[i];
  }
  return sum / table.length;
}

export function quantTableToString(table) {
  const rows = [];
  for (let v = 0; v < 8; v += 1) {
    const cells = [];
    for (let u = 0; u < 8; u += 1) {
      cells.push(String(table[v * 8 + u]).padStart(3, ' '));
    }
    rows.push(cells.join(' '));
  }
  return rows.join('\n');
}

export function isQuantTableValid(table) {
  if (!table || table.length !== 64) {
    return false;
  }
  for (let i = 0; i < 64; i += 1) {
    if (!Number.isInteger(table[i]) || table[i] < 1 || table[i] > 255) {
      return false;
    }
  }
  return true;
}
