// Prediction and reconstruction, shared verbatim by encoder and decoder.
// The encoder reconstructs every macroblock it encodes so its reference
// frame is bit-identical to the decoder's; that is what keeps P-frames
// from drifting. Intra prediction is flat 128, inter prediction is motion
// compensation from the reference, skip copies the co-located block.

import { dct8x8, idct8x8 } from './dct.mjs';
import { blockToZigzag, zigzagToBlock } from './entropy.mjs';
import {
  clampSample,
  createPlane,
  extractBlock,
  extractBlockBilinear,
  insertBlock,
} from './planes.mjs';
import { deblockPlanes } from './quality.mjs';
import { dequantizeBlock, getQuantTables, quantizeBlock } from './quant.mjs';
import {
  MB_MODE_INTRA,
  MB_MODE_SKIP,
  componentRegionSize,
  macroblockLayout,
  paddedDimensions,
} from './syntax.mjs';

export function createEmptyPlanes(width, height, subsampling = '420', fillValue = 128) {
  const dims = paddedDimensions(width, height, subsampling);
  return {
    y: createPlane(dims.yWidth, dims.yHeight, fillValue, Float64Array),
    cb: createPlane(dims.chromaWidth, dims.chromaHeight, 128, Float64Array),
    cr: createPlane(dims.chromaWidth, dims.chromaHeight, 128, Float64Array),
    dims,
  };
}

export function clonePlanes(planes) {
  return {
    y: { data: planes.y.data.slice(), width: planes.y.width, height: planes.y.height },
    cb: { data: planes.cb.data.slice(), width: planes.cb.width, height: planes.cb.height },
    cr: { data: planes.cr.data.slice(), width: planes.cr.width, height: planes.cr.height },
  };
}

function predictComponent(referencePlane, region, mbX, mbY, mvx, mvy) {
  const originX = mbX * region.width + (mvx / 2) * region.scaleX;
  const originY = mbY * region.height + (mvy / 2) * region.scaleY;
  if (Number.isInteger(originX) && Number.isInteger(originY)) {
    return extractBlock(referencePlane, originX, originY, region.width, region.height);
  }
  return extractBlockBilinear(referencePlane, originX, originY, region.width, region.height);
}

export function predictMacroblock(referencePlanes, mbX, mbY, mode, mvx, mvy, subsampling = '420') {
  const prediction = {};
  for (const component of ['y', 'cb', 'cr']) {
    const region = componentRegionSize(subsampling, component);
    if (mode === MB_MODE_INTRA || !referencePlanes) {
      prediction[component] = createPlane(region.width, region.height, 128, Float64Array);
      continue;
    }
    const effectiveMvx = mode === MB_MODE_SKIP ? 0 : mvx;
    const effectiveMvy = mode === MB_MODE_SKIP ? 0 : mvy;
    prediction[component] = predictComponent(
      referencePlanes[component], region, mbX, mbY, effectiveMvx, effectiveMvy,
    );
  }
  return prediction;
}

export function extractMacroblockSource(sourcePlanes, mbX, mbY, subsampling = '420') {
  const source = {};
  for (const component of ['y', 'cb', 'cr']) {
    const region = componentRegionSize(subsampling, component);
    source[component] = extractBlock(
      sourcePlanes[component],
      mbX * region.width,
      mbY * region.height,
      region.width,
      region.height,
    );
  }
  return source;
}

export function macroblockResidual(source, prediction) {
  const residual = {};
  for (const component of ['y', 'cb', 'cr']) {
    const width = source[component].width;
    const height = source[component].height;
    const plane = createPlane(width, height, 0, Float64Array);
    for (let i = 0; i < width * height; i += 1) {
      plane.data[i] = source[component].data[i] - prediction[component].data[i];
    }
    residual[component] = plane;
  }
  return residual;
}

export function transformMacroblockResidual(source, prediction, layout, quantTables, options = {}) {
  const deadZone = options.deadZone ?? 0;
  const blocks = [];
  for (const blockInfo of layout) {
    const component = blockInfo.component;
    const residualBlock = new Float64Array(64);
    const sourceRegion = source[component];
    const predictionRegion = prediction[component];
    for (let y = 0; y < 8; y += 1) {
      for (let x = 0; x < 8; x += 1) {
        const index = (blockInfo.offsetY + y) * sourceRegion.width + blockInfo.offsetX + x;
        residualBlock[y * 8 + x] = sourceRegion.data[index] - predictionRegion.data[index];
      }
    }
    const coefficients = dct8x8(residualBlock);
    const quantized = quantizeBlock(coefficients, quantTables[component], { deadZone });
    blocks.push(blockToZigzag(quantized));
  }
  return blocks;
}

export function inverseTransformBlock(quantizedZigzag, quantTable) {
  const quantizedRaster = zigzagToBlock(quantizedZigzag);
  const dequantized = dequantizeBlock(quantizedRaster, quantTable);
  return idct8x8(dequantized);
}

export function reconstructMacroblock(prediction, blocks, layout, quantTables) {
  const reconstructed = {};
  for (const component of ['y', 'cb', 'cr']) {
    const region = prediction[component];
    reconstructed[component] = createPlane(region.width, region.height, 0, Float64Array);
    reconstructed[component].data.set(region.data);
  }
  if (blocks === null) {
    for (const component of ['y', 'cb', 'cr']) {
      const plane = reconstructed[component];
      for (let i = 0; i < plane.data.length; i += 1) {
        plane.data[i] = Math.round(clampSample(plane.data[i]));
      }
    }
    return reconstructed;
  }
  for (let blockIndex = 0; blockIndex < layout.length; blockIndex += 1) {
    const blockInfo = layout[blockIndex];
    const component = blockInfo.component;
    const residual = inverseTransformBlock(blocks[blockIndex], quantTables[component]);
    const region = reconstructed[component];
    for (let y = 0; y < 8; y += 1) {
      for (let x = 0; x < 8; x += 1) {
        const index = (blockInfo.offsetY + y) * region.width + blockInfo.offsetX + x;
        const value = prediction[component].data[index] + residual[y * 8 + x];
        region.data[index] = Math.round(clampSample(value));
      }
    }
  }
  return reconstructed;
}

export function blitMacroblock(planes, macroblockPlanes, mbX, mbY, subsampling = '420') {
  for (const component of ['y', 'cb', 'cr']) {
    const region = componentRegionSize(subsampling, component);
    insertBlock(
      planes[component],
      macroblockPlanes[component],
      mbX * region.width,
      mbY * region.height,
    );
  }
  return planes;
}

export function reconstructFramePlanes(macroblocks, referencePlanes, width, height, options = {}) {
  const subsampling = options.subsampling ?? '420';
  const quality = options.quality ?? 85;
  const tableSet = options.tableSet ?? 'jpeg';
  const dims = paddedDimensions(width, height, subsampling);
  const layout = macroblockLayout(subsampling);
  const quantTables = getQuantTables(quality, tableSet);
  const planes = createEmptyPlanes(width, height, subsampling);
  for (let index = 0; index < macroblocks.length; index += 1) {
    const mb = macroblocks[index];
    const mbX = index % dims.mbCols;
    const mbY = Math.floor(index / dims.mbCols);
    const prediction = predictMacroblock(
      referencePlanes, mbX, mbY, mb.mode, mb.mvx ?? 0, mb.mvy ?? 0, subsampling,
    );
    const reconstructed = reconstructMacroblock(prediction, mb.blocks, layout, quantTables);
    blitMacroblock(planes, reconstructed, mbX, mbY, subsampling);
  }
  if (options.deblock) {
    const filtered = deblockPlanes(planes, options.deblockOptions ?? {});
    planes.y = filtered.y;
    planes.cb = filtered.cb;
    planes.cr = filtered.cr;
  }
  return planes;
}

export function concealFramePlanes(previousPlanes, width, height, subsampling = '420') {
  if (previousPlanes) {
    return clonePlanes(previousPlanes);
  }
  const planes = createEmptyPlanes(width, height, subsampling, 128);
  return { y: planes.y, cb: planes.cb, cr: planes.cr };
}

export function macroblockSad(source, prediction) {
  let sad = 0;
  let samples = 0;
  for (const component of ['y', 'cb', 'cr']) {
    const weight = component === 'y' ? 1 : 0.5;
    const count = source[component].width * source[component].height;
    for (let i = 0; i < count; i += 1) {
      sad += Math.abs(source[component].data[i] - prediction[component].data[i]) * weight;
    }
    samples += count * weight;
  }
  return { sad, perSample: sad / samples, samples };
}

export function macroblockVariance(source) {
  const plane = source.y;
  const count = plane.width * plane.height;
  let sum = 0;
  for (let i = 0; i < count; i += 1) {
    sum += plane.data[i];
  }
  const mean = sum / count;
  let varianceSum = 0;
  let sadFromMean = 0;
  for (let i = 0; i < count; i += 1) {
    const difference = plane.data[i] - mean;
    varianceSum += difference * difference;
    sadFromMean += Math.abs(difference);
  }
  return {
    mean,
    variance: varianceSum / count,
    sadFromMean,
    perPixel: sadFromMean / count,
  };
}

export function macroblockMaxDifference(source, prediction) {
  let max = 0;
  for (const component of ['y', 'cb', 'cr']) {
    const count = source[component].width * source[component].height;
    for (let i = 0; i < count; i += 1) {
      const difference = Math.abs(source[component].data[i] - prediction[component].data[i]);
      if (difference > max) {
        max = difference;
      }
    }
  }
  return max;
}
