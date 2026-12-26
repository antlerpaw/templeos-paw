// Motion estimation and compensation: block matching with SAD / SSD / SATD
// costs, full search, three-step search, diamond search and hierarchical
// search, half-pixel refinement, median motion-vector prediction, and
// motion-compensated prediction of whole planes.

import {
  assertPlane,
  createPlane,
  downsamplePlane2x,
  extractBlock,
  extractBlockBilinear,
  sampleBilinear,
  sampleClamped,
} from './planes.mjs';
import { satdOfDifference } from './dct.mjs';

export const SEARCH_ALGORITHMS = ['full', 'three-step', 'diamond', 'hierarchical'];
export const COST_METRICS = ['sad', 'ssd', 'satd', 'mae'];

export function blockSad(currentBlock, referencePlane, originX, originY) {
  let sad = 0;
  for (let y = 0; y < currentBlock.height; y += 1) {
    for (let x = 0; x < currentBlock.width; x += 1) {
      const reference = sampleClamped(referencePlane, originX + x, originY + y);
      sad += Math.abs(currentBlock.data[y * currentBlock.width + x] - reference);
    }
  }
  return sad;
}

export function blockSsd(currentBlock, referencePlane, originX, originY) {
  let ssd = 0;
  for (let y = 0; y < currentBlock.height; y += 1) {
    for (let x = 0; x < currentBlock.width; x += 1) {
      const reference = sampleClamped(referencePlane, originX + x, originY + y);
      const difference = currentBlock.data[y * currentBlock.width + x] - reference;
      ssd += difference * difference;
    }
  }
  return ssd;
}

export function blockDifference(currentBlock, referencePlane, originX, originY) {
  const difference = new Float64Array(currentBlock.width * currentBlock.height);
  for (let y = 0; y < currentBlock.height; y += 1) {
    for (let x = 0; x < currentBlock.width; x += 1) {
      const reference = sampleClamped(referencePlane, originX + x, originY + y);
      difference[y * currentBlock.width + x] = currentBlock.data[y * currentBlock.width + x] - reference;
    }
  }
  return difference;
}

export function blockCost(currentBlock, referencePlane, originX, originY, metric = 'sad') {
  if (metric === 'sad') {
    return blockSad(currentBlock, referencePlane, originX, originY);
  }
  if (metric === 'mae') {
    const sad = blockSad(currentBlock, referencePlane, originX, originY);
    return sad / (currentBlock.width * currentBlock.height);
  }
  if (metric === 'ssd') {
    return blockSsd(currentBlock, referencePlane, originX, originY);
  }
  if (metric === 'satd') {
    const size = currentBlock.width;
    if (size !== currentBlock.height || (size & (size - 1)) !== 0) {
      return blockSad(currentBlock, referencePlane, originX, originY);
    }
    const difference = blockDifference(currentBlock, referencePlane, originX, originY);
    return satdOfDifference(difference, size);
  }
  throw new RangeError(`unknown cost metric: ${metric}`);
}

export function sadBetweenBlocks(a, b) {
  if (a.width !== b.width || a.height !== b.height) {
    throw new RangeError('SAD needs blocks of equal size');
  }
  let sad = 0;
  const count = a.width * a.height;
  for (let i = 0; i < count; i += 1) {
    sad += Math.abs(a.data[i] - b.data[i]);
  }
  return sad;
}

export function maxAbsDifference(a, b) {
  let max = 0;
  const count = Math.min(a.data.length, b.data.length);
  for (let i = 0; i < count; i += 1) {
    const difference = Math.abs(a.data[i] - b.data[i]);
    if (difference > max) {
      max = difference;
    }
  }
  return max;
}

function clampSearchRange(origin, range, planeSize, blockSize) {
  const min = Math.max(-range, -origin - blockSize + 1);
  const max = Math.min(range, planeSize - origin - 1);
  return { min, max };
}

export function fullSearchMotion(currentBlock, referencePlane, originX, originY, options = {}) {
  assertPlane(referencePlane, 'referencePlane');
  const range = options.searchRange ?? 16;
  const metric = options.metric ?? 'sad';
  const rangeX = clampSearchRange(originX, range, referencePlane.width, currentBlock.width);
  const rangeY = clampSearchRange(originY, range, referencePlane.height, currentBlock.height);
  let best = { mvx: 0, mvy: 0, cost: Infinity, checked: 0 };
  const centerBias = options.centerBias ?? 0;
  for (let dy = rangeY.min; dy <= rangeY.max; dy += 1) {
    for (let dx = rangeX.min; dx <= rangeX.max; dx += 1) {
      const rawCost = blockCost(currentBlock, referencePlane, originX + dx, originY + dy, metric);
      const cost = rawCost + centerBias * (Math.abs(dx) + Math.abs(dy));
      best.checked += 1;
      if (cost < best.cost) {
        best = { mvx: dx, mvy: dy, cost, rawCost, checked: best.checked };
      }
    }
  }
  return best;
}

export function threeStepSearchMotion(currentBlock, referencePlane, originX, originY, options = {}) {
  const range = options.searchRange ?? 16;
  const metric = options.metric ?? 'sad';
  let step = 1;
  while (step * 2 <= range) {
    step *= 2;
  }
  let centerX = 0;
  let centerY = 0;
  let bestCost = blockCost(currentBlock, referencePlane, originX, originY, metric);
  let checked = 1;
  while (step >= 1) {
    for (let dy = -step; dy <= step; dy += step) {
      for (let dx = -step; dx <= step; dx += step) {
        if (dx === 0 && dy === 0) {
          continue;
        }
        const candidateX = centerX + dx;
        const candidateY = centerY + dy;
        if (Math.abs(candidateX) > range || Math.abs(candidateY) > range) {
          continue;
        }
        const cost = blockCost(
          currentBlock, referencePlane, originX + candidateX, originY + candidateY, metric,
        );
        checked += 1;
        if (cost < bestCost) {
          bestCost = cost;
          centerX = candidateX;
          centerY = candidateY;
        }
      }
    }
    step = Math.floor(step / 2);
  }
  return { mvx: centerX, mvy: centerY, cost: bestCost, rawCost: bestCost, checked };
}

const LARGE_DIAMOND = [
  [0, 0], [0, -2], [1, -1], [2, 0], [1, 1], [0, 2], [-1, 1], [-2, 0], [-1, -1],
];
const SMALL_DIAMOND = [
  [0, 0], [0, -1], [1, 0], [0, 1], [-1, 0],
];

export function diamondSearchMotion(currentBlock, referencePlane, originX, originY, options = {}) {
  const range = options.searchRange ?? 16;
  const metric = options.metric ?? 'sad';
  const visited = new Set();
  let centerX = 0;
  let centerY = 0;
  let bestCost = Infinity;
  let checked = 0;
  const evaluate = (dx, dy) => {
    const key = `${dx},${dy}`;
    if (visited.has(key)) {
      return Infinity;
    }
    visited.add(key);
    if (Math.abs(dx) > range || Math.abs(dy) > range) {
      return Infinity;
    }
    checked += 1;
    return blockCost(currentBlock, referencePlane, originX + dx, originY + dy, metric);
  };
  let searching = true;
  while (searching) {
    let bestDx = centerX;
    let bestDy = centerY;
    for (const [offsetX, offsetY] of LARGE_DIAMOND) {
      const dx = centerX + offsetX;
      const dy = centerY + offsetY;
      const cost = evaluate(dx, dy);
      if (cost < bestCost) {
        bestCost = cost;
        bestDx = dx;
        bestDy = dy;
      }
    }
    if (bestDx === centerX && bestDy === centerY) {
      searching = false;
    } else {
      centerX = bestDx;
      centerY = bestDy;
    }
  }
  for (const [offsetX, offsetY] of SMALL_DIAMOND) {
    const dx = centerX + offsetX;
    const dy = centerY + offsetY;
    const cost = evaluate(dx, dy);
    if (cost < bestCost) {
      bestCost = cost;
      centerX = dx;
      centerY = dy;
    }
  }
  return { mvx: centerX, mvy: centerY, cost: bestCost, rawCost: bestCost, checked };
}

export function hierarchicalSearchMotion(currentBlock, referencePlane, originX, originY, options = {}) {
  const range = options.searchRange ?? 16;
  const metric = options.metric ?? 'sad';
  const coarseCurrent = downsamplePlane2x(currentBlock, 'box');
  const coarseReference = downsamplePlane2x(referencePlane, 'box');
  const coarseOriginX = Math.floor(originX / 2);
  const coarseOriginY = Math.floor(originY / 2);
  const coarse = fullSearchMotion(coarseCurrent, coarseReference, coarseOriginX, coarseOriginY, {
    searchRange: Math.ceil(range / 2),
    metric: 'sad',
  });
  let centerX = coarse.mvx * 2;
  let centerY = coarse.mvy * 2;
  let bestCost = blockCost(currentBlock, referencePlane, originX + centerX, originY + centerY, metric);
  let checked = coarse.checked + 1;
  for (let dy = -2; dy <= 2; dy += 1) {
    for (let dx = -2; dx <= 2; dx += 1) {
      const candidateX = centerX + dx;
      const candidateY = centerY + dy;
      if (Math.abs(candidateX) > range || Math.abs(candidateY) > range) {
        continue;
      }
      const cost = blockCost(
        currentBlock, referencePlane, originX + candidateX, originY + candidateY, metric,
      );
      checked += 1;
      if (cost < bestCost) {
        bestCost = cost;
        centerX = candidateX;
        centerY = candidateY;
      }
    }
  }
  return { mvx: centerX, mvy: centerY, cost: bestCost, rawCost: bestCost, checked };
}

export function searchMotion(currentBlock, referencePlane, originX, originY, options = {}) {
  const algorithm = options.algorithm ?? 'full';
  switch (algorithm) {
    case 'full':
      return fullSearchMotion(currentBlock, referencePlane, originX, originY, options);
    case 'three-step':
      return threeStepSearchMotion(currentBlock, referencePlane, originX, originY, options);
    case 'diamond':
      return diamondSearchMotion(currentBlock, referencePlane, originX, originY, options);
    case 'hierarchical':
      return hierarchicalSearchMotion(currentBlock, referencePlane, originX, originY, options);
    default:
      throw new RangeError(`unknown search algorithm: ${algorithm}`);
  }
}

export function halfPelBlockCost(currentBlock, referencePlane, originX, originY, mvxHalf, mvyHalf) {
  const predicted = extractBlockBilinear(
    referencePlane,
    originX + mvxHalf / 2,
    originY + mvyHalf / 2,
    currentBlock.width,
    currentBlock.height,
  );
  return sadBetweenBlocks(currentBlock, predicted);
}

export function refineHalfPel(currentBlock, referencePlane, originX, originY, integerMv) {
  let bestMvx = integerMv.mvx * 2;
  let bestMvy = integerMv.mvy * 2;
  let bestCost = halfPelBlockCost(currentBlock, referencePlane, originX, originY, bestMvx, bestMvy);
  let checked = 1;
  for (let dy = -1; dy <= 1; dy += 1) {
    for (let dx = -1; dx <= 1; dx += 1) {
      if (dx === 0 && dy === 0) {
        continue;
      }
      const candidateX = integerMv.mvx * 2 + dx;
      const candidateY = integerMv.mvy * 2 + dy;
      const cost = halfPelBlockCost(
        currentBlock, referencePlane, originX, originY, candidateX, candidateY,
      );
      checked += 1;
      if (cost < bestCost) {
        bestCost = cost;
        bestMvx = candidateX;
        bestMvy = candidateY;
      }
    }
  }
  return { mvx: bestMvx, mvy: bestMvy, cost: bestCost, checked, halfPel: true };
}

export function medianOfThree(a, b, c) {
  if (a > b) {
    if (b > c) {
      return b;
    }
    return a > c ? c : a;
  }
  if (a > c) {
    return a;
  }
  return b > c ? c : b;
}

export function predictMotionVector(left, top, topRight) {
  const candidates = [left, top, topRight].filter((mv) => mv !== null && mv !== undefined);
  if (candidates.length === 0) {
    return { mvx: 0, mvy: 0 };
  }
  if (candidates.length === 1) {
    return { mvx: candidates[0].mvx, mvy: candidates[0].mvy };
  }
  if (candidates.length === 2) {
    return {
      mvx: Math.round((candidates[0].mvx + candidates[1].mvx) / 2),
      mvy: Math.round((candidates[0].mvy + candidates[1].mvy) / 2),
    };
  }
  return {
    mvx: medianOfThree(left.mvx, top.mvx, topRight.mvx),
    mvy: medianOfThree(left.mvy, top.mvy, topRight.mvy),
  };
}

export function motionVectorFromField(field, mbCols, mbX, mbY) {
  if (mbX < 0 || mbY < 0 || mbX >= mbCols) {
    return null;
  }
  const index = mbY * mbCols + mbX;
  if (index >= field.length) {
    return null;
  }
  return field[index];
}

export function predictMotionVectorFromField(field, mbCols, mbX, mbY) {
  const left = motionVectorFromField(field, mbCols, mbX - 1, mbY);
  const top = motionVectorFromField(field, mbCols, mbX, mbY - 1);
  let topRight = motionVectorFromField(field, mbCols, mbX + 1, mbY - 1);
  if (topRight === null) {
    topRight = motionVectorFromField(field, mbCols, mbX - 1, mbY - 1);
  }
  return predictMotionVector(left, top, topRight);
}

export function motionVectorBitEstimate(mv, predictor) {
  const dx = mv.mvx - predictor.mvx;
  const dy = mv.mvy - predictor.mvy;
  const bitsFor = (value) => {
    const mapped = value <= 0 ? -2 * value : 2 * value - 1;
    return 2 * Math.floor(Math.log2(mapped + 1)) + 1;
  };
  return bitsFor(dx) + bitsFor(dy);
}

export function estimateMotionField(currentPlane, referencePlane, options = {}) {
  assertPlane(currentPlane, 'currentPlane');
  assertPlane(referencePlane, 'referencePlane');
  const blockSize = options.blockSize ?? 16;
  const cols = Math.ceil(currentPlane.width / blockSize);
  const rows = Math.ceil(currentPlane.height / blockSize);
  const field = [];
  let totalCost = 0;
  let totalChecked = 0;
  for (let by = 0; by < rows; by += 1) {
    for (let bx = 0; bx < cols; bx += 1) {
      const block = extractBlock(currentPlane, bx * blockSize, by * blockSize, blockSize, blockSize);
      const result = searchMotion(block, referencePlane, bx * blockSize, by * blockSize, options);
      field.push({
        mvx: result.mvx * 2,
        mvy: result.mvy * 2,
        cost: result.cost,
        bx,
        by,
      });
      totalCost += result.cost;
      totalChecked += result.checked;
    }
  }
  return { field, cols, rows, blockSize, totalCost, totalChecked };
}

export function motionCompensatePlane(referencePlane, field, cols, rows, blockSize = 16) {
  assertPlane(referencePlane, 'referencePlane');
  const width = cols * blockSize;
  const height = rows * blockSize;
  const out = createPlane(width, height, 0, Float64Array);
  for (let by = 0; by < rows; by += 1) {
    for (let bx = 0; bx < cols; bx += 1) {
      const mv = field[by * cols + bx] ?? { mvx: 0, mvy: 0 };
      const originX = bx * blockSize + mv.mvx / 2;
      const originY = by * blockSize + mv.mvy / 2;
      for (let y = 0; y < blockSize; y += 1) {
        for (let x = 0; x < blockSize; x += 1) {
          const value = Number.isInteger(originX) && Number.isInteger(originY)
            ? sampleClamped(referencePlane, originX + x, originY + y)
            : sampleBilinear(referencePlane, originX + x, originY + y);
          out.data[(by * blockSize + y) * width + bx * blockSize + x] = value;
        }
      }
    }
  }
  return out;
}

export function globalMotionEstimate(field) {
  if (field.length === 0) {
    return { mvx: 0, mvy: 0, inliers: 0 };
  }
  const sortedX = field.map((mv) => mv.mvx).sort((a, b) => a - b);
  const sortedY = field.map((mv) => mv.mvy).sort((a, b) => a - b);
  const medianX = sortedX[Math.floor(sortedX.length / 2)];
  const medianY = sortedY[Math.floor(sortedY.length / 2)];
  let inliers = 0;
  for (const mv of field) {
    if (Math.abs(mv.mvx - medianX) <= 2 && Math.abs(mv.mvy - medianY) <= 2) {
      inliers += 1;
    }
  }
  return { mvx: medianX, mvy: medianY, inliers, total: field.length };
}

export function smoothMotionField(field, cols, rows) {
  const out = field.map((mv) => ({ ...mv }));
  for (let by = 0; by < rows; by += 1) {
    for (let bx = 0; bx < cols; bx += 1) {
      const neighbours = [];
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          const nx = bx + dx;
          const ny = by + dy;
          if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) {
            continue;
          }
          neighbours.push(field[ny * cols + nx]);
        }
      }
      const sortedX = neighbours.map((mv) => mv.mvx).sort((a, b) => a - b);
      const sortedY = neighbours.map((mv) => mv.mvy).sort((a, b) => a - b);
      out[by * cols + bx].mvx = sortedX[Math.floor(sortedX.length / 2)];
      out[by * cols + bx].mvy = sortedY[Math.floor(sortedY.length / 2)];
    }
  }
  return out;
}

export function motionFieldStats(field) {
  if (field.length === 0) {
    return { count: 0, zeroCount: 0, meanMagnitude: 0, maxMagnitude: 0 };
  }
  let zeroCount = 0;
  let magnitudeSum = 0;
  let maxMagnitude = 0;
  for (const mv of field) {
    if (mv.mvx === 0 && mv.mvy === 0) {
      zeroCount += 1;
    }
    const magnitude = Math.sqrt(mv.mvx * mv.mvx + mv.mvy * mv.mvy) / 2;
    magnitudeSum += magnitude;
    if (magnitude > maxMagnitude) {
      maxMagnitude = magnitude;
    }
  }
  return {
    count: field.length,
    zeroCount,
    zeroFraction: zeroCount / field.length,
    meanMagnitude: magnitudeSum / field.length,
    maxMagnitude,
  };
}

export function isStaticBlock(currentBlock, referencePlane, originX, originY, thresholdPerPixel = 2) {
  const sad = blockSad(currentBlock, referencePlane, originX, originY);
  const perPixel = sad / (currentBlock.width * currentBlock.height);
  return { static: perPixel <= thresholdPerPixel, sad, perPixel };
}
