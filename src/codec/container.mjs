// Paw video container (.pawv): a fixed header, a JSON metadata block, an
// index of frame entries for seeking, then the frame payloads themselves.
// Every payload carries a CRC-32 in the index so corruption is detectable
// before decoding, and keyframe flags let a player seek without scanning.
//
// Layout:
//   0  magic "PAWV"
//   4  version u8, flags u8, header size u16le
//   8  width u32le, height u32le
//   16 fps numerator u32le, fps denominator u32le
//   24 frame count u32le, metadata length u32le
//   32 index offset u32le, index entry size u16le, reserved u16le
//   40 header CRC-32 u32le (over bytes 0..39)
//   44 metadata JSON, then index entries, then payloads

import { ByteReader, ByteWriter, crc32 } from './bitstream.mjs';
import { FRAME_TYPE_I, frameTypeName } from './syntax.mjs';

export const CONTAINER_MAGIC = 'PAWV';
export const CONTAINER_VERSION = 1;
export const CONTAINER_HEADER_SIZE = 44;
export const INDEX_ENTRY_SIZE = 24;

export class ContainerError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ContainerError';
  }
}

export function serializeContainer(video) {
  const {
    width,
    height,
    fpsNumerator = 30,
    fpsDenominator = 1,
    frames,
    metadata = {},
  } = video;
  if (!Number.isInteger(width) || width <= 0) {
    throw new ContainerError(`invalid container width ${width}`);
  }
  if (!Number.isInteger(height) || height <= 0) {
    throw new ContainerError(`invalid container height ${height}`);
  }
  if (!Array.isArray(frames)) {
    throw new ContainerError('container frames must be an array');
  }
  const metadataBytes = new TextEncoder().encode(JSON.stringify(metadata));
  const indexOffset = CONTAINER_HEADER_SIZE + metadataBytes.length;
  const payloadOffset = indexOffset + frames.length * INDEX_ENTRY_SIZE;
  const writer = new ByteWriter(payloadOffset + 1024);
  writer.writeAscii(CONTAINER_MAGIC);
  writer.writeUint8(CONTAINER_VERSION);
  writer.writeUint8(0);
  writer.writeUint16LE(CONTAINER_HEADER_SIZE);
  writer.writeUint32LE(width);
  writer.writeUint32LE(height);
  writer.writeUint32LE(fpsNumerator);
  writer.writeUint32LE(fpsDenominator);
  writer.writeUint32LE(frames.length);
  writer.writeUint32LE(metadataBytes.length);
  writer.writeUint32LE(indexOffset);
  writer.writeUint16LE(INDEX_ENTRY_SIZE);
  writer.writeUint16LE(0);
  const headerSoFar = writer.finish();
  writer.writeUint32LE(crc32(headerSoFar));
  writer.writeBytes(metadataBytes);
  let offset = payloadOffset;
  const entries = frames.map((frame, index) => {
    const entry = {
      index,
      offset,
      length: frame.payload.length,
      type: frame.type,
      keyframe: frame.type === FRAME_TYPE_I,
      pts: frame.pts ?? index,
      crc: crc32(frame.payload),
    };
    offset += frame.payload.length;
    return entry;
  });
  for (const entry of entries) {
    writer.writeUint32LE(entry.offset);
    writer.writeUint32LE(entry.length);
    writer.writeUint32LE(entry.pts);
    writer.writeUint32LE(entry.crc);
    writer.writeUint8(entry.type);
    writer.writeUint8(entry.keyframe ? 1 : 0);
    writer.writeUint16LE(0);
    writer.writeUint32LE(0);
  }
  for (const frame of frames) {
    writer.writeBytes(frame.payload);
  }
  return writer.finish();
}

export function parseContainer(bytes, options = {}) {
  if (!(bytes instanceof Uint8Array)) {
    throw new ContainerError('container data must be a Uint8Array');
  }
  if (bytes.length < CONTAINER_HEADER_SIZE) {
    throw new ContainerError(`container too small: ${bytes.length} bytes`);
  }
  const reader = new ByteReader(bytes);
  const magic = reader.readAscii(4);
  if (magic !== CONTAINER_MAGIC) {
    throw new ContainerError(`bad container magic: ${JSON.stringify(magic)}`);
  }
  const version = reader.readUint8();
  if (version !== CONTAINER_VERSION) {
    throw new ContainerError(`unsupported container version ${version}`);
  }
  const flags = reader.readUint8();
  const headerSize = reader.readUint16LE();
  const width = reader.readUint32LE();
  const height = reader.readUint32LE();
  const fpsNumerator = reader.readUint32LE();
  const fpsDenominator = reader.readUint32LE();
  const frameCount = reader.readUint32LE();
  const metadataLength = reader.readUint32LE();
  const indexOffset = reader.readUint32LE();
  const indexEntrySize = reader.readUint16LE();
  reader.readUint16LE();
  const storedCrc = reader.readUint32LE();
  const computedCrc = crc32(bytes.subarray(0, 40));
  if (storedCrc !== computedCrc && !options.ignoreHeaderCrc) {
    throw new ContainerError('container header CRC mismatch');
  }
  if (headerSize !== CONTAINER_HEADER_SIZE) {
    throw new ContainerError(`unexpected header size ${headerSize}`);
  }
  if (indexEntrySize !== INDEX_ENTRY_SIZE) {
    throw new ContainerError(`unexpected index entry size ${indexEntrySize}`);
  }
  let metadata = {};
  if (metadataLength > 0) {
    const metadataBytes = bytes.subarray(CONTAINER_HEADER_SIZE, CONTAINER_HEADER_SIZE + metadataLength);
    try {
      metadata = JSON.parse(new TextDecoder().decode(metadataBytes));
    } catch {
      if (!options.ignoreMetadataErrors) {
        throw new ContainerError('container metadata is not valid JSON');
      }
      metadata = {};
    }
  }
  const frames = [];
  const indexReader = new ByteReader(bytes, indexOffset);
  for (let i = 0; i < frameCount; i += 1) {
    const offset = indexReader.readUint32LE();
    const length = indexReader.readUint32LE();
    const pts = indexReader.readUint32LE();
    const crc = indexReader.readUint32LE();
    const type = indexReader.readUint8();
    const keyframeFlag = indexReader.readUint8();
    indexReader.readUint16LE();
    indexReader.readUint32LE();
    if (offset + length > bytes.length) {
      throw new ContainerError(`frame ${i} payload overruns container`);
    }
    const payload = bytes.slice(offset, offset + length);
    const crcOk = crc32(payload) === crc;
    if (!crcOk && options.strictCrc) {
      throw new ContainerError(`frame ${i} CRC mismatch`);
    }
    frames.push({
      index: i,
      offset,
      length,
      pts,
      type,
      typeName: frameTypeName(type),
      keyframe: keyframeFlag !== 0,
      crc,
      crcOk,
      payload,
    });
  }
  return {
    version,
    flags,
    width,
    height,
    fpsNumerator,
    fpsDenominator,
    fps: fpsDenominator === 0 ? 0 : fpsNumerator / fpsDenominator,
    frameCount,
    metadata,
    frames,
    totalBytes: bytes.length,
  };
}

export function validateContainer(bytes) {
  const problems = [];
  let parsed = null;
  try {
    parsed = parseContainer(bytes);
  } catch (error) {
    problems.push(error.message);
    return { valid: false, problems, parsed: null };
  }
  if (parsed.width <= 0 || parsed.height <= 0) {
    problems.push('non-positive dimensions');
  }
  if (parsed.frameCount === 0) {
    problems.push('container has no frames');
  }
  if (parsed.frames.length > 0 && !parsed.frames[0].keyframe) {
    problems.push('first frame is not a keyframe');
  }
  let previousPts = -1;
  for (const frame of parsed.frames) {
    if (!frame.crcOk) {
      problems.push(`frame ${frame.index} CRC mismatch`);
    }
    if (frame.pts <= previousPts) {
      problems.push(`frame ${frame.index} pts is not increasing`);
    }
    previousPts = frame.pts;
    if (frame.length === 0) {
      problems.push(`frame ${frame.index} is empty`);
    }
  }
  return { valid: problems.length === 0, problems, parsed };
}

export function findKeyframeBefore(container, frameIndex) {
  let best = -1;
  for (const frame of container.frames) {
    if (frame.index > frameIndex) {
      break;
    }
    if (frame.keyframe) {
      best = frame.index;
    }
  }
  return best;
}

export function keyframeIndices(container) {
  const indices = [];
  for (const frame of container.frames) {
    if (frame.keyframe) {
      indices.push(frame.index);
    }
  }
  return indices;
}

export function containerStats(container) {
  let payloadBytes = 0;
  let keyframeBytes = 0;
  let keyframes = 0;
  let largestFrame = 0;
  let smallestFrame = Infinity;
  for (const frame of container.frames) {
    payloadBytes += frame.length;
    if (frame.keyframe) {
      keyframes += 1;
      keyframeBytes += frame.length;
    }
    if (frame.length > largestFrame) {
      largestFrame = frame.length;
    }
    if (frame.length < smallestFrame) {
      smallestFrame = frame.length;
    }
  }
  const frameCount = container.frames.length;
  const durationSeconds = container.fps > 0 ? frameCount / container.fps : 0;
  const rawBytes = container.width * container.height * 4 * frameCount;
  return {
    frameCount,
    keyframes,
    payloadBytes,
    totalBytes: container.totalBytes,
    overheadBytes: container.totalBytes - payloadBytes,
    averageFrameBytes: frameCount === 0 ? 0 : payloadBytes / frameCount,
    averageKeyframeBytes: keyframes === 0 ? 0 : keyframeBytes / keyframes,
    largestFrame,
    smallestFrame: frameCount === 0 ? 0 : smallestFrame,
    durationSeconds,
    bitrateBitsPerSecond: durationSeconds > 0 ? (container.totalBytes * 8) / durationSeconds : 0,
    rawBytes,
    compressionRatio: payloadBytes === 0 ? 0 : rawBytes / container.totalBytes,
    bitsPerPixel: frameCount === 0
      ? 0
      : (container.totalBytes * 8) / (container.width * container.height * frameCount),
  };
}

export function extractFramePayload(container, frameIndex) {
  const frame = container.frames[frameIndex];
  if (!frame) {
    throw new ContainerError(`frame index ${frameIndex} out of range`);
  }
  return frame.payload;
}

export function sliceContainer(container, startFrame, endFrame) {
  const start = Math.max(0, startFrame);
  const end = Math.min(container.frames.length, endFrame);
  const keyframeStart = findKeyframeBefore(container, start);
  if (keyframeStart < 0) {
    throw new ContainerError('no keyframe at or before slice start');
  }
  const frames = [];
  for (let i = keyframeStart; i < end; i += 1) {
    const frame = container.frames[i];
    frames.push({
      type: frame.type,
      pts: frame.pts - container.frames[keyframeStart].pts,
      payload: frame.payload,
    });
  }
  return serializeContainer({
    width: container.width,
    height: container.height,
    fpsNumerator: container.fpsNumerator,
    fpsDenominator: container.fpsDenominator,
    frames,
    metadata: { ...container.metadata, slicedFrom: keyframeStart },
  });
}

export function mergeContainers(containers) {
  if (containers.length === 0) {
    throw new ContainerError('nothing to merge');
  }
  const first = containers[0];
  const frames = [];
  let ptsOffset = 0;
  for (const container of containers) {
    if (container.width !== first.width || container.height !== first.height) {
      throw new ContainerError('cannot merge containers with different dimensions');
    }
    for (const frame of container.frames) {
      frames.push({
        type: frame.type,
        pts: frame.pts + ptsOffset,
        payload: frame.payload,
      });
    }
    ptsOffset += container.frames.length;
  }
  return serializeContainer({
    width: first.width,
    height: first.height,
    fpsNumerator: first.fpsNumerator,
    fpsDenominator: first.fpsDenominator,
    frames,
    metadata: { ...first.metadata, mergedParts: containers.length },
  });
}

export function isPawContainer(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 4) {
    return false;
  }
  return bytes[0] === 0x50 && bytes[1] === 0x41 && bytes[2] === 0x57 && bytes[3] === 0x56;
}
