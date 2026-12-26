// Video encoder: GOP structure with periodic and scene-cut keyframes,
// macroblock mode decision (skip / intra / inter), motion estimation,
// transform + quantization of residuals, and entropy coding into frame
// payloads that are muxed into the Paw container.

import { rgbaToPlanes } from './color.mjs';
import { serializeContainer } from './container.mjs';
import {
  refineHalfPel,
  searchMotion,
} from './motion.mjs';
import { extractBlock, padPlaneToSize, planeStats } from './planes.mjs';
import { isSceneCut, rgbaPsnr } from './quality.mjs';
import { planesToRgba } from './color.mjs';
import {
  blitMacroblock,
  clonePlanes,
  createEmptyPlanes,
  extractMacroblockSource,
  macroblockMaxDifference,
  macroblockSad,
  macroblockVariance,
  predictMacroblock,
  reconstructMacroblock,
  transformMacroblockResidual,
} from './reconstruct.mjs';
import { deblockPlanes } from './quality.mjs';
import {
  adaptQuality,
  clampQuality,
  getQuantTables,
} from './quant.mjs';
import {
  FRAME_TYPE_I,
  FRAME_TYPE_P,
  MB_MODE_INTER,
  MB_MODE_INTRA,
  MB_MODE_SKIP,
  macroblockLayout,
  paddedDimensions,
  summarizeMacroblocks,
  writeFramePayload,
} from './syntax.mjs';

export const DEFAULT_ENCODER_OPTIONS = {
  quality: 85,
  gopSize: 12,
  fps: 30,
  searchRange: 12,
  searchAlgorithm: 'full',
  metric: 'sad',
  halfPel: false,
  deblock: true,
  subsampling: '420',
  tableSet: 'jpeg',
  entropyMode: 'dynamic',
  sceneCutThreshold: 0.5,
  skipThresholdPerPixel: 2.0,
  intraRefreshPeriod: 0,
  targetBytesPerFrame: 0,
  chromaFilter: 'box',
};

export function normalizeEncoderOptions(options = {}) {
  const merged = { ...DEFAULT_ENCODER_OPTIONS, ...options };
  merged.quality = clampQuality(merged.quality);
  if (!Number.isInteger(merged.width) || merged.width <= 0) {
    throw new RangeError(`encoder width must be a positive integer, got ${merged.width}`);
  }
  if (!Number.isInteger(merged.height) || merged.height <= 0) {
    throw new RangeError(`encoder height must be a positive integer, got ${merged.height}`);
  }
  if (!Number.isInteger(merged.gopSize) || merged.gopSize <= 0) {
    throw new RangeError(`gopSize must be a positive integer, got ${merged.gopSize}`);
  }
  if (merged.searchRange < 0 || merged.searchRange > 64) {
    throw new RangeError(`searchRange must be in [0, 64], got ${merged.searchRange}`);
  }
  return merged;
}

export function analyzeFrameComplexity(planes) {
  const yStats = planeStats(planes.y);
  let gradientSum = 0;
  let gradientCount = 0;
  for (let y = 0; y < planes.y.height; y += 1) {
    for (let x = 1; x < planes.y.width; x += 1) {
      gradientSum += Math.abs(planes.y.data[y * planes.y.width + x]
        - planes.y.data[y * planes.y.width + x - 1]);
      gradientCount += 1;
    }
  }
  return {
    lumaMean: yStats.mean,
    lumaStdDev: yStats.stdDev,
    meanGradient: gradientCount === 0 ? 0 : gradientSum / gradientCount,
    complexity: yStats.stdDev + (gradientCount === 0 ? 0 : gradientSum / gradientCount) * 4,
  };
}

export class VideoEncoder {
  constructor(options = {}) {
    this.options = normalizeEncoderOptions(options);
    this.width = this.options.width;
    this.height = this.options.height;
    this.dims = paddedDimensions(this.width, this.height, this.options.subsampling);
    this.layout = macroblockLayout(this.options.subsampling);
    this.currentQuality = this.options.quality;
    this.frameIndex = 0;
    this.framesSinceKeyframe = Infinity;
    this.referencePlanes = null;
    this.previousSourceY = null;
    this.encodedFrames = [];
    this.totalPayloadBytes = 0;
    this.keyframeCount = 0;
  }

  reset() {
    this.currentQuality = this.options.quality;
    this.frameIndex = 0;
    this.framesSinceKeyframe = Infinity;
    this.referencePlanes = null;
    this.previousSourceY = null;
    this.encodedFrames = [];
    this.totalPayloadBytes = 0;
    this.keyframeCount = 0;
  }

  prepareSourcePlanes(rgba) {
    if (rgba.length < this.width * this.height * 4) {
      throw new RangeError(`RGBA frame too small: ${rgba.length} < ${this.width * this.height * 4}`);
    }
    const planes = rgbaToPlanes(rgba, this.width, this.height, {
      subsampling: this.options.subsampling,
      chromaFilter: this.options.chromaFilter,
    });
    return {
      y: padPlaneToSize(planes.y, this.dims.yWidth, this.dims.yHeight),
      cb: padPlaneToSize(planes.cb, this.dims.chromaWidth, this.dims.chromaHeight),
      cr: padPlaneToSize(planes.cr, this.dims.chromaWidth, this.dims.chromaHeight),
    };
  }

  decideFrameType(sourcePlanes, forceKeyframe) {
    if (forceKeyframe || this.referencePlanes === null) {
      return { type: FRAME_TYPE_I, reason: 'forced-or-first' };
    }
    if (this.framesSinceKeyframe >= this.options.gopSize) {
      return { type: FRAME_TYPE_I, reason: 'gop' };
    }
    if (this.previousSourceY && isSceneCut(
      sourcePlanes.y, this.previousSourceY, this.options.sceneCutThreshold,
    )) {
      return { type: FRAME_TYPE_I, reason: 'scene-cut' };
    }
    return { type: FRAME_TYPE_P, reason: 'inter' };
  }

  encodeMacroblock(sourcePlanes, reconstructedPlanes, mbX, mbY, frameType, quantTables) {
    const subsampling = this.options.subsampling;
    const source = extractMacroblockSource(sourcePlanes, mbX, mbY, subsampling);
    if (frameType === FRAME_TYPE_I) {
      const prediction = predictMacroblock(null, mbX, mbY, MB_MODE_INTRA, 0, 0, subsampling);
      const blocks = transformMacroblockResidual(source, prediction, this.layout, quantTables);
      const reconstructed = reconstructMacroblock(prediction, blocks, this.layout, quantTables);
      blitMacroblock(reconstructedPlanes, reconstructed, mbX, mbY, subsampling);
      return { mode: MB_MODE_INTRA, mvx: 0, mvy: 0, blocks };
    }
    const zeroPrediction = predictMacroblock(
      this.referencePlanes, mbX, mbY, MB_MODE_SKIP, 0, 0, subsampling,
    );
    const zeroSad = macroblockSad(source, zeroPrediction);
    const intraRefreshColumn = this.options.intraRefreshPeriod > 0
      && mbX === this.frameIndex % this.dims.mbCols;
    if (!intraRefreshColumn
      && zeroSad.perSample <= this.options.skipThresholdPerPixel
      && macroblockMaxDifference(source, zeroPrediction) <= 16) {
      const reconstructed = reconstructMacroblock(zeroPrediction, null, this.layout, quantTables);
      blitMacroblock(reconstructedPlanes, reconstructed, mbX, mbY, subsampling);
      return { mode: MB_MODE_SKIP, mvx: 0, mvy: 0, blocks: null };
    }
    const lumaBlock = extractBlock(sourcePlanes.y, mbX * 16, mbY * 16, 16, 16);
    const searchResult = searchMotion(
      lumaBlock,
      this.referencePlanes.y,
      mbX * 16,
      mbY * 16,
      {
        algorithm: this.options.searchAlgorithm,
        searchRange: this.options.searchRange,
        metric: this.options.metric,
        centerBias: 0.5,
      },
    );
    let mvx = searchResult.mvx * 2;
    let mvy = searchResult.mvy * 2;
    if (this.options.halfPel) {
      const refined = refineHalfPel(
        lumaBlock, this.referencePlanes.y, mbX * 16, mbY * 16, searchResult,
      );
      if (refined.cost <= searchResult.cost) {
        mvx = refined.mvx;
        mvy = refined.mvy;
      }
    }
    const interPrediction = predictMacroblock(
      this.referencePlanes, mbX, mbY, MB_MODE_INTER, mvx, mvy, subsampling,
    );
    const interSad = macroblockSad(source, interPrediction);
    const variance = macroblockVariance(source);
    const preferIntra = intraRefreshColumn
      || (interSad.perSample > variance.perPixel * 1.15 + 6 && interSad.perSample > 14);
    if (preferIntra) {
      const prediction = predictMacroblock(null, mbX, mbY, MB_MODE_INTRA, 0, 0, subsampling);
      const blocks = transformMacroblockResidual(source, prediction, this.layout, quantTables);
      const reconstructed = reconstructMacroblock(prediction, blocks, this.layout, quantTables);
      blitMacroblock(reconstructedPlanes, reconstructed, mbX, mbY, subsampling);
      return { mode: MB_MODE_INTRA, mvx: 0, mvy: 0, blocks };
    }
    const blocks = transformMacroblockResidual(
      source, interPrediction, this.layout, quantTables, { deadZone: 0.08 },
    );
    const reconstructed = reconstructMacroblock(interPrediction, blocks, this.layout, quantTables);
    blitMacroblock(reconstructedPlanes, reconstructed, mbX, mbY, subsampling);
    return { mode: MB_MODE_INTER, mvx, mvy, blocks };
  }

  encodeFrame(rgba, options = {}) {
    const sourcePlanes = this.prepareSourcePlanes(rgba);
    const decision = this.decideFrameType(sourcePlanes, options.forceKeyframe ?? false);
    const frameType = decision.type;
    const quality = this.currentQuality;
    const quantTables = getQuantTables(quality, this.options.tableSet);
    const reconstructedPlanes = createEmptyPlanes(this.width, this.height, this.options.subsampling);
    const macroblocks = [];
    for (let mbY = 0; mbY < this.dims.mbRows; mbY += 1) {
      for (let mbX = 0; mbX < this.dims.mbCols; mbX += 1) {
        const mb = this.encodeMacroblock(
          sourcePlanes, reconstructedPlanes, mbX, mbY, frameType, quantTables,
        );
        macroblocks.push(mb);
      }
    }
    let referencePlanes = {
      y: reconstructedPlanes.y,
      cb: reconstructedPlanes.cb,
      cr: reconstructedPlanes.cr,
    };
    if (this.options.deblock) {
      referencePlanes = deblockPlanes(referencePlanes);
    }
    const { bytes, stats } = writeFramePayload({
      type: frameType,
      quality,
      deblock: this.options.deblock,
      subsampling: this.options.subsampling,
      tableSet: this.options.tableSet,
      entropyMode: this.options.entropyMode,
      mbCols: this.dims.mbCols,
      mbRows: this.dims.mbRows,
      macroblocks,
    });
    const reconstructedRgba = planesToRgba(referencePlanes, this.width, this.height, {
      subsampling: this.options.subsampling,
    });
    const psnr = rgbaPsnr(rgba, reconstructedRgba);
    const summary = summarizeMacroblocks(macroblocks);
    const result = {
      payload: bytes,
      type: frameType,
      typeName: frameType === FRAME_TYPE_I ? 'I' : 'P',
      pts: this.frameIndex,
      quality,
      reason: decision.reason,
      psnr,
      stats,
      macroblocks: summary,
      complexity: analyzeFrameComplexity(sourcePlanes),
    };
    this.encodedFrames.push({ type: frameType, pts: this.frameIndex, payload: bytes });
    this.totalPayloadBytes += bytes.length;
    if (frameType === FRAME_TYPE_I) {
      this.keyframeCount += 1;
      this.framesSinceKeyframe = 1;
    } else {
      this.framesSinceKeyframe += 1;
    }
    this.referencePlanes = clonePlanes(referencePlanes);
    this.previousSourceY = sourcePlanes.y;
    this.frameIndex += 1;
    if (this.options.targetBytesPerFrame > 0) {
      this.currentQuality = adaptQuality(
        this.currentQuality, bytes.length, this.options.targetBytesPerFrame,
      );
    }
    return result;
  }

  finalize(metadata = {}) {
    const fpsNumerator = this.options.fpsNumerator ?? Math.round(this.options.fps * 1000);
    const fpsDenominator = this.options.fpsDenominator ?? 1000;
    const bytes = serializeContainer({
      width: this.width,
      height: this.height,
      fpsNumerator,
      fpsDenominator,
      frames: this.encodedFrames,
      metadata: {
        codec: 'paw-video',
        quality: this.options.quality,
        gopSize: this.options.gopSize,
        subsampling: this.options.subsampling,
        tableSet: this.options.tableSet,
        entropyMode: this.options.entropyMode,
        deblock: this.options.deblock,
        ...metadata,
      },
    });
    return bytes;
  }

  get stats() {
    return {
      framesEncoded: this.frameIndex,
      keyframes: this.keyframeCount,
      totalPayloadBytes: this.totalPayloadBytes,
      averageFrameBytes: this.frameIndex === 0 ? 0 : this.totalPayloadBytes / this.frameIndex,
      currentQuality: this.currentQuality,
    };
  }
}

function frameDataOf(frame) {
  if (frame instanceof Uint8Array || frame instanceof Uint8ClampedArray) {
    return frame;
  }
  if (frame && frame.data) {
    return frame.data;
  }
  throw new TypeError('frame must be an RGBA buffer or { data, width, height }');
}

export function encodeVideo(frames, options = {}) {
  if (!Array.isArray(frames) || frames.length === 0) {
    throw new RangeError('encodeVideo needs at least one frame');
  }
  const first = frames[0];
  const width = options.width ?? first.width;
  const height = options.height ?? first.height;
  const encoder = new VideoEncoder({ ...options, width, height });
  const frameResults = [];
  for (const frame of frames) {
    frameResults.push(encoder.encodeFrame(frameDataOf(frame)));
  }
  const bytes = encoder.finalize(options.metadata ?? {});
  const rawBytes = width * height * 4 * frames.length;
  let psnrSum = 0;
  let minPsnr = Infinity;
  for (const result of frameResults) {
    psnrSum += result.psnr;
    if (result.psnr < minPsnr) {
      minPsnr = result.psnr;
    }
  }
  return {
    bytes,
    width,
    height,
    frameResults,
    stats: {
      ...encoder.stats,
      containerBytes: bytes.length,
      rawBytes,
      compressionRatio: rawBytes / bytes.length,
      averagePsnr: psnrSum / frameResults.length,
      minPsnr,
      bitsPerPixel: (bytes.length * 8) / (width * height * frames.length),
    },
  };
}

export function encodeStillImage(rgba, width, height, options = {}) {
  const encoder = new VideoEncoder({ ...options, width, height, gopSize: 1 });
  const result = encoder.encodeFrame(rgba, { forceKeyframe: true });
  return {
    payload: result.payload,
    container: encoder.finalize({ stillImage: true }),
    psnr: result.psnr,
    stats: result.stats,
  };
}

export function estimateRawFrameBytes(width, height, subsampling = '420') {
  const dims = paddedDimensions(width, height, subsampling);
  return dims.yWidth * dims.yHeight + dims.chromaWidth * dims.chromaHeight * 2;
}
