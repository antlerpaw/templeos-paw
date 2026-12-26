// Single-channel image planes: the currency of the whole codec.
// A plane is { data, width, height } with row-major samples. Data may be a
// Uint8ClampedArray (display samples), Float64Array (transform domain) or
// Int16Array (quantized coefficients); helpers never assume one of them.

export function assertPlane(plane, name = 'plane') {
  if (!plane || typeof plane !== 'object') {
    throw new TypeError(`${name} must be a plane object`);
  }
  if (!Number.isInteger(plane.width) || plane.width <= 0) {
    throw new TypeError(`${name}.width must be a positive integer`);
  }
  if (!Number.isInteger(plane.height) || plane.height <= 0) {
    throw new TypeError(`${name}.height must be a positive integer`);
  }
  if (!plane.data || plane.data.length < plane.width * plane.height) {
    throw new TypeError(`${name}.data is smaller than width*height`);
  }
  return plane;
}

export function createPlane(width, height, fillValue = 0, ArrayType = Uint8ClampedArray) {
  if (!Number.isInteger(width) || width <= 0) {
    throw new RangeError(`plane width must be a positive integer, got ${width}`);
  }
  if (!Number.isInteger(height) || height <= 0) {
    throw new RangeError(`plane height must be a positive integer, got ${height}`);
  }
  const data = new ArrayType(width * height);
  if (fillValue !== 0) {
    data.fill(fillValue);
  }
  return { data, width, height };
}

export function planeFromData(data, width, height) {
  if (data.length !== width * height) {
    throw new RangeError(`data length ${data.length} does not match ${width}x${height}`);
  }
  return { data, width, height };
}

export function clonePlane(plane) {
  assertPlane(plane);
  return { data: plane.data.slice(), width: plane.width, height: plane.height };
}

export function convertPlaneType(plane, ArrayType) {
  assertPlane(plane);
  const data = new ArrayType(plane.width * plane.height);
  data.set(plane.data.subarray(0, plane.width * plane.height));
  return { data, width: plane.width, height: plane.height };
}

export function fillPlane(plane, value) {
  assertPlane(plane);
  plane.data.fill(value, 0, plane.width * plane.height);
  return plane;
}

export function clampSample(value) {
  if (value < 0) {
    return 0;
  }
  if (value > 255) {
    return 255;
  }
  return value;
}

export function clampPlaneInPlace(plane) {
  assertPlane(plane);
  const count = plane.width * plane.height;
  for (let i = 0; i < count; i += 1) {
    plane.data[i] = clampSample(plane.data[i]);
  }
  return plane;
}

export function sampleClamped(plane, x, y) {
  const cx = x < 0 ? 0 : x >= plane.width ? plane.width - 1 : x;
  const cy = y < 0 ? 0 : y >= plane.height ? plane.height - 1 : y;
  return plane.data[cy * plane.width + cx];
}

export function sampleBilinear(plane, x, y) {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const topLeft = sampleClamped(plane, x0, y0);
  const topRight = sampleClamped(plane, x0 + 1, y0);
  const bottomLeft = sampleClamped(plane, x0, y0 + 1);
  const bottomRight = sampleClamped(plane, x0 + 1, y0 + 1);
  const top = topLeft + (topRight - topLeft) * fx;
  const bottom = bottomLeft + (bottomRight - bottomLeft) * fx;
  return top + (bottom - top) * fy;
}

export function extractBlock(plane, originX, originY, blockWidth, blockHeight, ArrayType = Float64Array) {
  assertPlane(plane);
  const block = createPlane(blockWidth, blockHeight, 0, ArrayType);
  for (let y = 0; y < blockHeight; y += 1) {
    for (let x = 0; x < blockWidth; x += 1) {
      block.data[y * blockWidth + x] = sampleClamped(plane, originX + x, originY + y);
    }
  }
  return block;
}

export function extractBlockBilinear(plane, originX, originY, blockWidth, blockHeight) {
  assertPlane(plane);
  const block = createPlane(blockWidth, blockHeight, 0, Float64Array);
  for (let y = 0; y < blockHeight; y += 1) {
    for (let x = 0; x < blockWidth; x += 1) {
      block.data[y * blockWidth + x] = sampleBilinear(plane, originX + x, originY + y);
    }
  }
  return block;
}

export function insertBlock(plane, block, originX, originY) {
  assertPlane(plane);
  assertPlane(block, 'block');
  for (let y = 0; y < block.height; y += 1) {
    const targetY = originY + y;
    if (targetY < 0 || targetY >= plane.height) {
      continue;
    }
    for (let x = 0; x < block.width; x += 1) {
      const targetX = originX + x;
      if (targetX < 0 || targetX >= plane.width) {
        continue;
      }
      plane.data[targetY * plane.width + targetX] = block.data[y * block.width + x];
    }
  }
  return plane;
}

export function cropPlane(plane, originX, originY, width, height) {
  assertPlane(plane);
  const out = createPlane(width, height, 0, plane.data.constructor);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      out.data[y * width + x] = sampleClamped(plane, originX + x, originY + y);
    }
  }
  return out;
}

export function padPlaneToMultiple(plane, multipleX, multipleY) {
  assertPlane(plane);
  const paddedWidth = Math.ceil(plane.width / multipleX) * multipleX;
  const paddedHeight = Math.ceil(plane.height / multipleY) * multipleY;
  if (paddedWidth === plane.width && paddedHeight === plane.height) {
    return clonePlane(plane);
  }
  const out = createPlane(paddedWidth, paddedHeight, 0, plane.data.constructor);
  for (let y = 0; y < paddedHeight; y += 1) {
    const sourceY = Math.min(y, plane.height - 1);
    for (let x = 0; x < paddedWidth; x += 1) {
      const sourceX = Math.min(x, plane.width - 1);
      out.data[y * paddedWidth + x] = plane.data[sourceY * plane.width + sourceX];
    }
  }
  return out;
}

export function padPlaneToSize(plane, width, height) {
  assertPlane(plane);
  const out = createPlane(width, height, 0, plane.data.constructor);
  for (let y = 0; y < height; y += 1) {
    const sourceY = Math.min(y, plane.height - 1);
    for (let x = 0; x < width; x += 1) {
      const sourceX = Math.min(x, plane.width - 1);
      out.data[y * width + x] = plane.data[sourceY * plane.width + sourceX];
    }
  }
  return out;
}

export function resizePlaneNearest(plane, width, height) {
  assertPlane(plane);
  const out = createPlane(width, height, 0, plane.data.constructor);
  const scaleX = plane.width / width;
  const scaleY = plane.height / height;
  for (let y = 0; y < height; y += 1) {
    const sourceY = Math.min(plane.height - 1, Math.floor(y * scaleY));
    for (let x = 0; x < width; x += 1) {
      const sourceX = Math.min(plane.width - 1, Math.floor(x * scaleX));
      out.data[y * width + x] = plane.data[sourceY * plane.width + sourceX];
    }
  }
  return out;
}

export function resizePlaneBilinear(plane, width, height) {
  assertPlane(plane);
  const out = createPlane(width, height, 0, Float64Array);
  const scaleX = plane.width / width;
  const scaleY = plane.height / height;
  for (let y = 0; y < height; y += 1) {
    const sourceY = (y + 0.5) * scaleY - 0.5;
    for (let x = 0; x < width; x += 1) {
      const sourceX = (x + 0.5) * scaleX - 0.5;
      out.data[y * width + x] = sampleBilinear(plane, sourceX, sourceY);
    }
  }
  return out;
}

export function flipPlaneHorizontal(plane) {
  assertPlane(plane);
  const out = createPlane(plane.width, plane.height, 0, plane.data.constructor);
  for (let y = 0; y < plane.height; y += 1) {
    for (let x = 0; x < plane.width; x += 1) {
      out.data[y * plane.width + x] = plane.data[y * plane.width + (plane.width - 1 - x)];
    }
  }
  return out;
}

export function flipPlaneVertical(plane) {
  assertPlane(plane);
  const out = createPlane(plane.width, plane.height, 0, plane.data.constructor);
  for (let y = 0; y < plane.height; y += 1) {
    const sourceRow = (plane.height - 1 - y) * plane.width;
    out.data.set(plane.data.subarray(sourceRow, sourceRow + plane.width), y * plane.width);
  }
  return out;
}

export function transposePlane(plane) {
  assertPlane(plane);
  const out = createPlane(plane.height, plane.width, 0, plane.data.constructor);
  for (let y = 0; y < plane.height; y += 1) {
    for (let x = 0; x < plane.width; x += 1) {
      out.data[x * plane.height + y] = plane.data[y * plane.width + x];
    }
  }
  return out;
}

export function rotatePlane90(plane, clockwise = true) {
  assertPlane(plane);
  const out = createPlane(plane.height, plane.width, 0, plane.data.constructor);
  for (let y = 0; y < plane.height; y += 1) {
    for (let x = 0; x < plane.width; x += 1) {
      const value = plane.data[y * plane.width + x];
      if (clockwise) {
        out.data[x * plane.height + (plane.height - 1 - y)] = value;
      } else {
        out.data[(plane.width - 1 - x) * plane.height + y] = value;
      }
    }
  }
  return out;
}

function assertSameSize(a, b, operation) {
  assertPlane(a, 'a');
  assertPlane(b, 'b');
  if (a.width !== b.width || a.height !== b.height) {
    throw new RangeError(`${operation} needs equal sizes, got ${a.width}x${a.height} and ${b.width}x${b.height}`);
  }
}

export function addPlanes(a, b, ArrayType = Float64Array) {
  assertSameSize(a, b, 'addPlanes');
  const out = createPlane(a.width, a.height, 0, ArrayType);
  const count = a.width * a.height;
  for (let i = 0; i < count; i += 1) {
    out.data[i] = a.data[i] + b.data[i];
  }
  return out;
}

export function subtractPlanes(a, b, ArrayType = Float64Array) {
  assertSameSize(a, b, 'subtractPlanes');
  const out = createPlane(a.width, a.height, 0, ArrayType);
  const count = a.width * a.height;
  for (let i = 0; i < count; i += 1) {
    out.data[i] = a.data[i] - b.data[i];
  }
  return out;
}

export function scalePlane(plane, factor, offset = 0, ArrayType = Float64Array) {
  assertPlane(plane);
  const out = createPlane(plane.width, plane.height, 0, ArrayType);
  const count = plane.width * plane.height;
  for (let i = 0; i < count; i += 1) {
    out.data[i] = plane.data[i] * factor + offset;
  }
  return out;
}

export function blendPlanes(a, b, alpha) {
  assertSameSize(a, b, 'blendPlanes');
  const clampedAlpha = Math.min(1, Math.max(0, alpha));
  const out = createPlane(a.width, a.height, 0, Float64Array);
  const count = a.width * a.height;
  for (let i = 0; i < count; i += 1) {
    out.data[i] = a.data[i] * (1 - clampedAlpha) + b.data[i] * clampedAlpha;
  }
  return out;
}

export function absoluteDifferencePlane(a, b) {
  assertSameSize(a, b, 'absoluteDifferencePlane');
  const out = createPlane(a.width, a.height, 0, Float64Array);
  const count = a.width * a.height;
  for (let i = 0; i < count; i += 1) {
    out.data[i] = Math.abs(a.data[i] - b.data[i]);
  }
  return out;
}

export function planeStats(plane) {
  assertPlane(plane);
  const count = plane.width * plane.height;
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  let sumSquares = 0;
  for (let i = 0; i < count; i += 1) {
    const value = plane.data[i];
    if (value < min) {
      min = value;
    }
    if (value > max) {
      max = value;
    }
    sum += value;
    sumSquares += value * value;
  }
  const mean = sum / count;
  const variance = Math.max(0, sumSquares / count - mean * mean);
  return {
    min,
    max,
    mean,
    variance,
    stdDev: Math.sqrt(variance),
    sum,
    count,
    energy: sumSquares,
  };
}

export function planeHistogram(plane, bins = 256) {
  assertPlane(plane);
  const histogram = new Uint32Array(bins);
  const count = plane.width * plane.height;
  for (let i = 0; i < count; i += 1) {
    const bin = Math.min(bins - 1, Math.max(0, Math.floor(plane.data[i] / 256 * bins)));
    histogram[bin] += 1;
  }
  return histogram;
}

export function histogramEntropy(histogram) {
  let total = 0;
  for (let i = 0; i < histogram.length; i += 1) {
    total += histogram[i];
  }
  if (total === 0) {
    return 0;
  }
  let entropy = 0;
  for (let i = 0; i < histogram.length; i += 1) {
    if (histogram[i] === 0) {
      continue;
    }
    const p = histogram[i] / total;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

export function planeEntropy(plane) {
  return histogramEntropy(planeHistogram(plane, 256));
}

export function gradientMagnitudePlane(plane) {
  assertPlane(plane);
  const out = createPlane(plane.width, plane.height, 0, Float64Array);
  for (let y = 0; y < plane.height; y += 1) {
    for (let x = 0; x < plane.width; x += 1) {
      const gx = sampleClamped(plane, x + 1, y) - sampleClamped(plane, x - 1, y);
      const gy = sampleClamped(plane, x, y + 1) - sampleClamped(plane, x, y - 1);
      out.data[y * plane.width + x] = Math.sqrt(gx * gx + gy * gy) / 2;
    }
  }
  return out;
}

export function laplacianPlane(plane) {
  assertPlane(plane);
  const out = createPlane(plane.width, plane.height, 0, Float64Array);
  for (let y = 0; y < plane.height; y += 1) {
    for (let x = 0; x < plane.width; x += 1) {
      const center = sampleClamped(plane, x, y);
      const neighbours = sampleClamped(plane, x - 1, y) + sampleClamped(plane, x + 1, y)
        + sampleClamped(plane, x, y - 1) + sampleClamped(plane, x, y + 1);
      out.data[y * plane.width + x] = neighbours - 4 * center;
    }
  }
  return out;
}

export function boxBlurPlane(plane, radius = 1) {
  assertPlane(plane);
  if (!Number.isInteger(radius) || radius < 0) {
    throw new RangeError(`blur radius must be a non-negative integer, got ${radius}`);
  }
  if (radius === 0) {
    return convertPlaneType(plane, Float64Array);
  }
  const horizontal = createPlane(plane.width, plane.height, 0, Float64Array);
  const windowSize = radius * 2 + 1;
  for (let y = 0; y < plane.height; y += 1) {
    let accumulator = 0;
    for (let x = -radius; x <= radius; x += 1) {
      accumulator += sampleClamped(plane, x, y);
    }
    for (let x = 0; x < plane.width; x += 1) {
      horizontal.data[y * plane.width + x] = accumulator / windowSize;
      accumulator -= sampleClamped(plane, x - radius, y);
      accumulator += sampleClamped(plane, x + radius + 1, y);
    }
  }
  const out = createPlane(plane.width, plane.height, 0, Float64Array);
  for (let x = 0; x < plane.width; x += 1) {
    let accumulator = 0;
    for (let y = -radius; y <= radius; y += 1) {
      accumulator += sampleClamped(horizontal, x, y);
    }
    for (let y = 0; y < plane.height; y += 1) {
      out.data[y * plane.width + x] = accumulator / windowSize;
      accumulator -= sampleClamped(horizontal, x, y - radius);
      accumulator += sampleClamped(horizontal, x, y + radius + 1);
    }
  }
  return out;
}

const GAUSSIAN_KERNEL_3 = [1, 2, 1];
const GAUSSIAN_KERNEL_5 = [1, 4, 6, 4, 1];

export function gaussianBlurPlane(plane, kernelSize = 3) {
  assertPlane(plane);
  const kernel = kernelSize === 5 ? GAUSSIAN_KERNEL_5 : GAUSSIAN_KERNEL_3;
  const radius = Math.floor(kernel.length / 2);
  const kernelSum = kernel.reduce((sum, value) => sum + value, 0);
  const horizontal = createPlane(plane.width, plane.height, 0, Float64Array);
  for (let y = 0; y < plane.height; y += 1) {
    for (let x = 0; x < plane.width; x += 1) {
      let accumulator = 0;
      for (let k = -radius; k <= radius; k += 1) {
        accumulator += sampleClamped(plane, x + k, y) * kernel[k + radius];
      }
      horizontal.data[y * plane.width + x] = accumulator / kernelSum;
    }
  }
  const out = createPlane(plane.width, plane.height, 0, Float64Array);
  for (let y = 0; y < plane.height; y += 1) {
    for (let x = 0; x < plane.width; x += 1) {
      let accumulator = 0;
      for (let k = -radius; k <= radius; k += 1) {
        accumulator += sampleClamped(horizontal, x, y + k) * kernel[k + radius];
      }
      out.data[y * plane.width + x] = accumulator / kernelSum;
    }
  }
  return out;
}

export function medianFilterPlane(plane, radius = 1) {
  assertPlane(plane);
  const out = createPlane(plane.width, plane.height, 0, Float64Array);
  const windowValues = [];
  for (let y = 0; y < plane.height; y += 1) {
    for (let x = 0; x < plane.width; x += 1) {
      windowValues.length = 0;
      for (let dy = -radius; dy <= radius; dy += 1) {
        for (let dx = -radius; dx <= radius; dx += 1) {
          windowValues.push(sampleClamped(plane, x + dx, y + dy));
        }
      }
      windowValues.sort((a, b) => a - b);
      out.data[y * plane.width + x] = windowValues[Math.floor(windowValues.length / 2)];
    }
  }
  return out;
}

export function thresholdPlane(plane, threshold, lowValue = 0, highValue = 255) {
  assertPlane(plane);
  const out = createPlane(plane.width, plane.height, 0, Uint8ClampedArray);
  const count = plane.width * plane.height;
  for (let i = 0; i < count; i += 1) {
    out.data[i] = plane.data[i] >= threshold ? highValue : lowValue;
  }
  return out;
}

export function downsamplePlane2x(plane, filter = 'box') {
  assertPlane(plane);
  const width = Math.ceil(plane.width / 2);
  const height = Math.ceil(plane.height / 2);
  const out = createPlane(width, height, 0, Float64Array);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const sx = x * 2;
      const sy = y * 2;
      if (filter === 'nearest') {
        out.data[y * width + x] = sampleClamped(plane, sx, sy);
      } else if (filter === 'triangle') {
        const center = sampleClamped(plane, sx, sy) * 4;
        const edges = (sampleClamped(plane, sx - 1, sy) + sampleClamped(plane, sx + 1, sy)
          + sampleClamped(plane, sx, sy - 1) + sampleClamped(plane, sx, sy + 1)) * 2;
        const corners = sampleClamped(plane, sx - 1, sy - 1) + sampleClamped(plane, sx + 1, sy - 1)
          + sampleClamped(plane, sx - 1, sy + 1) + sampleClamped(plane, sx + 1, sy + 1);
        out.data[y * width + x] = (center + edges + corners) / 16;
      } else {
        const sum = sampleClamped(plane, sx, sy) + sampleClamped(plane, sx + 1, sy)
          + sampleClamped(plane, sx, sy + 1) + sampleClamped(plane, sx + 1, sy + 1);
        out.data[y * width + x] = sum / 4;
      }
    }
  }
  return out;
}

export function upsamplePlane2x(plane, method = 'bilinear') {
  assertPlane(plane);
  const width = plane.width * 2;
  const height = plane.height * 2;
  const out = createPlane(width, height, 0, Float64Array);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (method === 'nearest') {
        out.data[y * width + x] = sampleClamped(plane, Math.floor(x / 2), Math.floor(y / 2));
      } else {
        out.data[y * width + x] = sampleBilinear(plane, (x - 0.5) / 2, (y - 0.5) / 2);
      }
    }
  }
  return out;
}

export function blockGridDimensions(width, height, blockSize = 8) {
  return {
    cols: Math.ceil(width / blockSize),
    rows: Math.ceil(height / blockSize),
    paddedWidth: Math.ceil(width / blockSize) * blockSize,
    paddedHeight: Math.ceil(height / blockSize) * blockSize,
  };
}

export function iterateBlocks(width, height, blockSize, callback) {
  const grid = blockGridDimensions(width, height, blockSize);
  let index = 0;
  for (let by = 0; by < grid.rows; by += 1) {
    for (let bx = 0; bx < grid.cols; bx += 1) {
      callback({ bx, by, x: bx * blockSize, y: by * blockSize, index });
      index += 1;
    }
  }
  return grid;
}
