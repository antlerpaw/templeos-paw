// Video decoder: parses the container, entropy-decodes frame payloads,
// reconstructs planes with motion compensation from the reference frame,
// and converts back to RGBA. Supports sequential decoding, seeking to a
// keyframe, and error concealment by repeating the previous frame.

import { planesToRgba } from './color.mjs';
import { containerStats, findKeyframeBefore, parseContainer } from './container.mjs';
import {
  clonePlanes,
  concealFramePlanes,
  reconstructFramePlanes,
} from './reconstruct.mjs';
import {
  FRAME_TYPE_I,
  FRAME_TYPE_P,
  frameTypeName,
  readFramePayload,
  summarizeMacroblocks,
} from './syntax.mjs';

export class DecoderError extends Error {
  constructor(message) {
    super(message);
    this.name = 'DecoderError';
  }
}

export class VideoDecoder {
  constructor(options = {}) {
    this.width = options.width ?? null;
    this.height = options.height ?? null;
    this.concealErrors = options.concealErrors ?? true;
    this.referencePlanes = null;
    this.framesDecoded = 0;
    this.concealedFrames = 0;
    this.lastFrameType = null;
  }

  reset() {
    this.referencePlanes = null;
    this.framesDecoded = 0;
    this.concealedFrames = 0;
    this.lastFrameType = null;
  }

  setDimensions(width, height) {
    this.width = width;
    this.height = height;
  }

  decodePayloadToPlanes(payload) {
    if (!this.width || !this.height) {
      throw new DecoderError('decoder dimensions are not set');
    }
    const frame = readFramePayload(payload);
    if (frame.type === FRAME_TYPE_P && this.referencePlanes === null) {
      if (!this.concealErrors) {
        throw new DecoderError('P-frame decoded without a reference frame');
      }
      const concealed = concealFramePlanes(null, this.width, this.height, frame.subsampling);
      this.concealedFrames += 1;
      this.referencePlanes = clonePlanes(concealed);
      this.framesDecoded += 1;
      this.lastFrameType = frame.type;
      return {
        planes: concealed,
        type: frame.type,
        typeName: frameTypeName(frame.type),
        quality: frame.quality,
        concealed: true,
        macroblocks: summarizeMacroblocks(frame.macroblocks),
      };
    }
    const planes = reconstructFramePlanes(
      frame.macroblocks,
      this.referencePlanes,
      this.width,
      this.height,
      {
        subsampling: frame.subsampling,
        quality: frame.quality,
        tableSet: frame.tableSet,
        deblock: frame.deblock,
      },
    );
    this.referencePlanes = clonePlanes(planes);
    this.framesDecoded += 1;
    this.lastFrameType = frame.type;
    return {
      planes,
      type: frame.type,
      typeName: frameTypeName(frame.type),
      quality: frame.quality,
      subsampling: frame.subsampling,
      tableSet: frame.tableSet,
      entropyMode: frame.entropyMode,
      deblock: frame.deblock,
      concealed: false,
      macroblocks: summarizeMacroblocks(frame.macroblocks),
      bitsRead: frame.bitsRead,
    };
  }

  decodePayload(payload) {
    const decoded = this.decodePayloadToPlanes(payload);
    const data = planesToRgba(decoded.planes, this.width, this.height, {
      subsampling: decoded.subsampling ?? '420',
    });
    return {
      data,
      width: this.width,
      height: this.height,
      type: decoded.type,
      typeName: decoded.typeName,
      quality: decoded.quality,
      concealed: decoded.concealed,
      macroblocks: decoded.macroblocks,
    };
  }

  decodeContainerFrame(container, frameIndex) {
    const entry = container.frames[frameIndex];
    if (!entry) {
      throw new DecoderError(`frame index ${frameIndex} out of range`);
    }
    if (!entry.crcOk && this.concealErrors && this.referencePlanes) {
      const concealed = concealFramePlanes(
        this.referencePlanes, this.width, this.height, '420',
      );
      this.concealedFrames += 1;
      this.framesDecoded += 1;
      const data = planesToRgba(concealed, this.width, this.height, { subsampling: '420' });
      return {
        data,
        width: this.width,
        height: this.height,
        type: entry.type,
        typeName: entry.typeName,
        pts: entry.pts,
        concealed: true,
        crcOk: false,
      };
    }
    const decoded = this.decodePayload(entry.payload);
    return { ...decoded, pts: entry.pts, crcOk: entry.crcOk };
  }
}

export function decodeVideo(bytes, options = {}) {
  const container = parseContainer(bytes, options);
  const decoder = new VideoDecoder({
    width: container.width,
    height: container.height,
    concealErrors: options.concealErrors ?? true,
  });
  const frames = [];
  for (let i = 0; i < container.frames.length; i += 1) {
    frames.push(decoder.decodeContainerFrame(container, i));
  }
  return {
    width: container.width,
    height: container.height,
    fps: container.fps,
    metadata: container.metadata,
    frames,
    stats: {
      ...containerStats(container),
      framesDecoded: decoder.framesDecoded,
      concealedFrames: decoder.concealedFrames,
    },
  };
}

export function decodeFrameAt(bytes, frameIndex, options = {}) {
  const container = parseContainer(bytes, options);
  if (frameIndex < 0 || frameIndex >= container.frames.length) {
    throw new DecoderError(`frame index ${frameIndex} out of range`);
  }
  const keyframeIndex = findKeyframeBefore(container, frameIndex);
  if (keyframeIndex < 0) {
    throw new DecoderError('no keyframe at or before requested frame');
  }
  const decoder = new VideoDecoder({
    width: container.width,
    height: container.height,
    concealErrors: options.concealErrors ?? true,
  });
  let decoded = null;
  for (let i = keyframeIndex; i <= frameIndex; i += 1) {
    decoded = decoder.decodeContainerFrame(container, i);
  }
  return {
    ...decoded,
    frameIndex,
    keyframeIndex,
    framesDecodedForSeek: frameIndex - keyframeIndex + 1,
  };
}

export function decodeStillImage(payload, width, height) {
  const decoder = new VideoDecoder({ width, height });
  const decoded = decoder.decodePayload(payload);
  if (decoded.type !== FRAME_TYPE_I) {
    throw new DecoderError('still image payload is not an I-frame');
  }
  return decoded;
}

export function inspectVideo(bytes) {
  const container = parseContainer(bytes);
  const stats = containerStats(container);
  const frameTypes = container.frames.map((frame) => frame.typeName).join('');
  return {
    width: container.width,
    height: container.height,
    fps: container.fps,
    frameCount: container.frameCount,
    metadata: container.metadata,
    frameTypes,
    keyframes: container.frames.filter((frame) => frame.keyframe).map((frame) => frame.index),
    stats,
    frames: container.frames.map((frame) => ({
      index: frame.index,
      type: frame.typeName,
      pts: frame.pts,
      bytes: frame.length,
      keyframe: frame.keyframe,
      crcOk: frame.crcOk,
    })),
  };
}

export function* iterateDecodedFrames(bytes, options = {}) {
  const container = parseContainer(bytes, options);
  const decoder = new VideoDecoder({
    width: container.width,
    height: container.height,
    concealErrors: options.concealErrors ?? true,
  });
  for (let i = 0; i < container.frames.length; i += 1) {
    yield decoder.decodeContainerFrame(container, i);
  }
}
