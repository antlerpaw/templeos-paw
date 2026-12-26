// Discrete cosine transform: separable float DCT-II / DCT-III for arbitrary
// block sizes, a specialised 8x8 path used by the codec, a 4x4 integer
// transform in the spirit of H.264, and the Walsh-Hadamard transform used
// for SATD motion costs.

const dctMatrixCache = new Map();

export function dctMatrix(size) {
  if (!Number.isInteger(size) || size <= 0) {
    throw new RangeError(`DCT size must be a positive integer, got ${size}`);
  }
  const cached = dctMatrixCache.get(size);
  if (cached) {
    return cached;
  }
  const matrix = new Float64Array(size * size);
  for (let u = 0; u < size; u += 1) {
    const scale = u === 0 ? Math.sqrt(1 / size) : Math.sqrt(2 / size);
    for (let x = 0; x < size; x += 1) {
      matrix[u * size + x] = scale * Math.cos(((2 * x + 1) * u * Math.PI) / (2 * size));
    }
  }
  dctMatrixCache.set(size, matrix);
  return matrix;
}

export function dct1d(input, output = new Float64Array(input.length)) {
  const size = input.length;
  const matrix = dctMatrix(size);
  for (let u = 0; u < size; u += 1) {
    let sum = 0;
    for (let x = 0; x < size; x += 1) {
      sum += input[x] * matrix[u * size + x];
    }
    output[u] = sum;
  }
  return output;
}

export function idct1d(input, output = new Float64Array(input.length)) {
  const size = input.length;
  const matrix = dctMatrix(size);
  for (let x = 0; x < size; x += 1) {
    let sum = 0;
    for (let u = 0; u < size; u += 1) {
      sum += input[u] * matrix[u * size + x];
    }
    output[x] = sum;
  }
  return output;
}

export function dct2d(block, size = 8) {
  if (block.length < size * size) {
    throw new RangeError(`block too small for ${size}x${size} DCT`);
  }
  const matrix = dctMatrix(size);
  const tmp = new Float64Array(size * size);
  const out = new Float64Array(size * size);
  for (let y = 0; y < size; y += 1) {
    for (let u = 0; u < size; u += 1) {
      let sum = 0;
      for (let x = 0; x < size; x += 1) {
        sum += block[y * size + x] * matrix[u * size + x];
      }
      tmp[y * size + u] = sum;
    }
  }
  for (let v = 0; v < size; v += 1) {
    for (let u = 0; u < size; u += 1) {
      let sum = 0;
      for (let y = 0; y < size; y += 1) {
        sum += tmp[y * size + u] * matrix[v * size + y];
      }
      out[v * size + u] = sum;
    }
  }
  return out;
}

export function idct2d(coefficients, size = 8) {
  if (coefficients.length < size * size) {
    throw new RangeError(`coefficients too small for ${size}x${size} IDCT`);
  }
  const matrix = dctMatrix(size);
  const tmp = new Float64Array(size * size);
  const out = new Float64Array(size * size);
  for (let v = 0; v < size; v += 1) {
    for (let x = 0; x < size; x += 1) {
      let sum = 0;
      for (let u = 0; u < size; u += 1) {
        sum += coefficients[v * size + u] * matrix[u * size + x];
      }
      tmp[v * size + x] = sum;
    }
  }
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let sum = 0;
      for (let v = 0; v < size; v += 1) {
        sum += tmp[v * size + x] * matrix[v * size + y];
      }
      out[y * size + x] = sum;
    }
  }
  return out;
}

export function dct8x8(block) {
  return dct2d(block, 8);
}

export function idct8x8(coefficients) {
  return idct2d(coefficients, 8);
}

export function dct4x4(block) {
  return dct2d(block, 4);
}

export function idct4x4(coefficients) {
  return idct2d(coefficients, 4);
}

export function dct16x16(block) {
  return dct2d(block, 16);
}

export function idct16x16(coefficients) {
  return idct2d(coefficients, 16);
}

const INTEGER_DCT4 = [
  [1, 1, 1, 1],
  [2, 1, -1, -2],
  [1, -1, -1, 1],
  [1, -2, 2, -1],
];

export function integerDct4x4(block) {
  const tmp = new Float64Array(16);
  const out = new Float64Array(16);
  for (let y = 0; y < 4; y += 1) {
    for (let u = 0; u < 4; u += 1) {
      let sum = 0;
      for (let x = 0; x < 4; x += 1) {
        sum += block[y * 4 + x] * INTEGER_DCT4[u][x];
      }
      tmp[y * 4 + u] = sum;
    }
  }
  for (let v = 0; v < 4; v += 1) {
    for (let u = 0; u < 4; u += 1) {
      let sum = 0;
      for (let y = 0; y < 4; y += 1) {
        sum += tmp[y * 4 + u] * INTEGER_DCT4[v][y];
      }
      out[v * 4 + u] = sum;
    }
  }
  return out;
}

export function integerIdct4x4(coefficients) {
  const tmp = new Float64Array(16);
  const out = new Float64Array(16);
  for (let v = 0; v < 4; v += 1) {
    for (let x = 0; x < 4; x += 1) {
      let sum = 0;
      for (let u = 0; u < 4; u += 1) {
        sum += coefficients[v * 4 + u] * INTEGER_DCT4[u][x];
      }
      tmp[v * 4 + x] = sum;
    }
  }
  for (let y = 0; y < 4; y += 1) {
    for (let x = 0; x < 4; x += 1) {
      let sum = 0;
      for (let v = 0; v < 4; v += 1) {
        sum += tmp[v * 4 + x] * INTEGER_DCT4[v][y];
      }
      out[y * 4 + x] = sum / 16;
    }
  }
  return out;
}

export function hadamardMatrix(size) {
  if (!Number.isInteger(size) || size <= 0 || (size & (size - 1)) !== 0) {
    throw new RangeError(`Hadamard size must be a power of two, got ${size}`);
  }
  let matrix = [[1]];
  let current = 1;
  while (current < size) {
    const next = [];
    for (let y = 0; y < current; y += 1) {
      next.push([...matrix[y], ...matrix[y]]);
    }
    for (let y = 0; y < current; y += 1) {
      next.push([...matrix[y], ...matrix[y].map((value) => -value)]);
    }
    matrix = next;
    current *= 2;
  }
  return matrix;
}

export function walshHadamard2d(block, size = 4) {
  const matrix = hadamardMatrix(size);
  const tmp = new Float64Array(size * size);
  const out = new Float64Array(size * size);
  for (let y = 0; y < size; y += 1) {
    for (let u = 0; u < size; u += 1) {
      let sum = 0;
      for (let x = 0; x < size; x += 1) {
        sum += block[y * size + x] * matrix[u][x];
      }
      tmp[y * size + u] = sum;
    }
  }
  for (let v = 0; v < size; v += 1) {
    for (let u = 0; u < size; u += 1) {
      let sum = 0;
      for (let y = 0; y < size; y += 1) {
        sum += tmp[y * size + u] * matrix[v][y];
      }
      out[v * size + u] = sum;
    }
  }
  return out;
}

export function satdOfDifference(difference, size = 4) {
  let total = 0;
  const subSize = size >= 8 ? 4 : size;
  for (let by = 0; by < size; by += subSize) {
    for (let bx = 0; bx < size; bx += subSize) {
      const subBlock = new Float64Array(subSize * subSize);
      for (let y = 0; y < subSize; y += 1) {
        for (let x = 0; x < subSize; x += 1) {
          subBlock[y * subSize + x] = difference[(by + y) * size + bx + x];
        }
      }
      const transformed = walshHadamard2d(subBlock, subSize);
      for (let i = 0; i < transformed.length; i += 1) {
        total += Math.abs(transformed[i]);
      }
    }
  }
  return total / 2;
}

export function blockEnergy(block) {
  let energy = 0;
  for (let i = 0; i < block.length; i += 1) {
    energy += block[i] * block[i];
  }
  return energy;
}

export function coefficientStats(coefficients, size = 8) {
  let nonZero = 0;
  let maxAbs = 0;
  let acEnergy = 0;
  for (let i = 0; i < coefficients.length; i += 1) {
    const magnitude = Math.abs(coefficients[i]);
    if (coefficients[i] !== 0) {
      nonZero += 1;
    }
    if (magnitude > maxAbs) {
      maxAbs = magnitude;
    }
    if (i !== 0) {
      acEnergy += coefficients[i] * coefficients[i];
    }
  }
  return {
    dc: coefficients[0],
    nonZero,
    zeroFraction: 1 - nonZero / (size * size),
    maxAbs,
    acEnergy,
    totalEnergy: blockEnergy(coefficients),
  };
}

export function energyCompaction(coefficients, size = 8) {
  const total = blockEnergy(coefficients);
  if (total === 0) {
    return { dcFraction: 1, lowFrequencyFraction: 1, total: 0 };
  }
  let lowFrequency = 0;
  for (let v = 0; v < size; v += 1) {
    for (let u = 0; u < size; u += 1) {
      if (u + v <= 2) {
        const value = coefficients[v * size + u];
        lowFrequency += value * value;
      }
    }
  }
  return {
    dcFraction: (coefficients[0] * coefficients[0]) / total,
    lowFrequencyFraction: lowFrequency / total,
    total,
  };
}

export function levelShiftBlock(block, shift = 128) {
  const out = new Float64Array(block.length);
  for (let i = 0; i < block.length; i += 1) {
    out[i] = block[i] - shift;
  }
  return out;
}

export function inverseLevelShiftBlock(block, shift = 128) {
  const out = new Float64Array(block.length);
  for (let i = 0; i < block.length; i += 1) {
    out[i] = block[i] + shift;
  }
  return out;
}

export function splitPlaneIntoBlocks(plane, blockSize = 8) {
  const cols = Math.ceil(plane.width / blockSize);
  const rows = Math.ceil(plane.height / blockSize);
  const blocks = [];
  for (let by = 0; by < rows; by += 1) {
    for (let bx = 0; bx < cols; bx += 1) {
      const block = new Float64Array(blockSize * blockSize);
      for (let y = 0; y < blockSize; y += 1) {
        const sourceY = Math.min(plane.height - 1, by * blockSize + y);
        for (let x = 0; x < blockSize; x += 1) {
          const sourceX = Math.min(plane.width - 1, bx * blockSize + x);
          block[y * blockSize + x] = plane.data[sourceY * plane.width + sourceX];
        }
      }
      blocks.push({ bx, by, data: block });
    }
  }
  return { blocks, cols, rows };
}

export function mergeBlocksIntoPlane(blocks, cols, rows, blockSize = 8) {
  const width = cols * blockSize;
  const height = rows * blockSize;
  const data = new Float64Array(width * height);
  for (const block of blocks) {
    for (let y = 0; y < blockSize; y += 1) {
      for (let x = 0; x < blockSize; x += 1) {
        const targetX = block.bx * blockSize + x;
        const targetY = block.by * blockSize + y;
        data[targetY * width + targetX] = block.data[y * blockSize + x];
      }
    }
  }
  return { data, width, height };
}

export function dctBasisImage(u, v, size = 8) {
  const coefficients = new Float64Array(size * size);
  coefficients[v * size + u] = 1;
  return idct2d(coefficients, size);
}

export function dominantFrequency(coefficients, size = 8) {
  let bestIndex = 0;
  let bestMagnitude = -1;
  for (let i = 1; i < size * size; i += 1) {
    const magnitude = Math.abs(coefficients[i]);
    if (magnitude > bestMagnitude) {
      bestMagnitude = magnitude;
      bestIndex = i;
    }
  }
  return {
    u: bestIndex % size,
    v: Math.floor(bestIndex / size),
    magnitude: bestMagnitude,
    value: coefficients[bestIndex],
  };
}
