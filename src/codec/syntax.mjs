// Frame syntax: how macroblocks, motion vectors and quantized coefficients
// are laid out in a frame payload. The encoder and decoder share this module
// so the bit layout can never drift between them.
//
// Payload layout:
//   byte 0   frame type (0 = I, 1 = P)
//   byte 1   quality (1..100)
//   byte 2   flags: bit0 deblock, bit1 static entropy, bits2-3 subsampling,
//            bits4-5 quantization table set
//   varint   macroblock columns, macroblock rows
//   [dynamic entropy] packed nibbles: 13 DC code lengths + 178 AC lengths
//   bits     macroblocks in raster order: mode, MV delta, DC/AC symbols

import {
  BitReader,
  BitWriter,
  ByteReader,
  ByteWriter,
  packNibbles,
  unpackNibbles,
} from './bitstream.mjs';
import {
  AC_ALPHABET_SIZE,
  AC_EOB_SYMBOL,
  AC_ZRL_SYMBOL,
  DC_ALPHABET_SIZE,
  HuffmanCode,
  acSymbolParts,
  amplitudeToBits,
  analyzeBlock,
  bitsToAmplitude,
  buildStaticHuffmanTables,
} from './entropy.mjs';
import { predictMotionVectorFromField } from './motion.mjs';
import { quantTableSetId, quantTableSetName } from './quant.mjs';

export const FRAME_TYPE_I = 0;
export const FRAME_TYPE_P = 1;
export const MB_MODE_SKIP = 0;
export const MB_MODE_INTRA = 1;
export const MB_MODE_INTER = 2;
export const FRAME_HUFFMAN_MAX_LENGTH = 15;

const SUBSAMPLING_IDS = { 444: 0, 422: 1, 420: 2 };
const SUBSAMPLING_NAMES = ['444', '422', '420'];

export function subsamplingId(subsampling) {
  const id = SUBSAMPLING_IDS[subsampling];
  if (id === undefined) {
    throw new RangeError(`codec does not support subsampling ${subsampling}`);
  }
  return id;
}

export function subsamplingName(id) {
  const name = SUBSAMPLING_NAMES[id];
  if (!name) {
    throw new RangeError(`unknown subsampling id ${id}`);
  }
  return name;
}

export function componentRegionSize(subsampling, component) {
  if (component === 'y') {
    return { width: 16, height: 16, scaleX: 1, scaleY: 1 };
  }
  if (subsampling === '444') {
    return { width: 16, height: 16, scaleX: 1, scaleY: 1 };
  }
  if (subsampling === '422') {
    return { width: 8, height: 16, scaleX: 0.5, scaleY: 1 };
  }
  if (subsampling === '420') {
    return { width: 8, height: 8, scaleX: 0.5, scaleY: 0.5 };
  }
  throw new RangeError(`unknown subsampling ${subsampling}`);
}

export function macroblockLayout(subsampling) {
  const blocks = [];
  const addComponentBlocks = (component) => {
    const region = componentRegionSize(subsampling, component);
    for (let by = 0; by < region.height / 8; by += 1) {
      for (let bx = 0; bx < region.width / 8; bx += 1) {
        blocks.push({
          component,
          offsetX: bx * 8,
          offsetY: by * 8,
          regionWidth: region.width,
          regionHeight: region.height,
          scaleX: region.scaleX,
          scaleY: region.scaleY,
        });
      }
    }
  };
  addComponentBlocks('y');
  addComponentBlocks('cb');
  addComponentBlocks('cr');
  return blocks;
}

export function paddedDimensions(width, height, subsampling) {
  const mbCols = Math.ceil(width / 16);
  const mbRows = Math.ceil(height / 16);
  const chromaRegion = componentRegionSize(subsampling, 'cb');
  return {
    mbCols,
    mbRows,
    yWidth: mbCols * 16,
    yHeight: mbRows * 16,
    chromaWidth: mbCols * chromaRegion.width,
    chromaHeight: mbRows * chromaRegion.height,
  };
}

export function frameTypeName(type) {
  if (type === FRAME_TYPE_I) {
    return 'I';
  }
  if (type === FRAME_TYPE_P) {
    return 'P';
  }
  return `unknown(${type})`;
}

export function mbModeName(mode) {
  switch (mode) {
    case MB_MODE_SKIP:
      return 'skip';
    case MB_MODE_INTRA:
      return 'intra';
    case MB_MODE_INTER:
      return 'inter';
    default:
      return `unknown(${mode})`;
  }
}

export function analyzeMacroblocks(macroblocks, mbCols, layout) {
  const dcFrequencies = new Uint32Array(DC_ALPHABET_SIZE);
  const acFrequencies = new Uint32Array(AC_ALPHABET_SIZE);
  const analyzed = [];
  const dcPredictors = { y: 0, cb: 0, cr: 0 };
  for (let index = 0; index < macroblocks.length; index += 1) {
    const mb = macroblocks[index];
    const mbX = index % mbCols;
    if (mbX === 0) {
      dcPredictors.y = 0;
      dcPredictors.cb = 0;
      dcPredictors.cr = 0;
    }
    if (mb.mode === MB_MODE_SKIP) {
      analyzed.push({ mode: mb.mode, mvx: 0, mvy: 0, blocks: null });
      continue;
    }
    const blocks = [];
    for (let blockIndex = 0; blockIndex < layout.length; blockIndex += 1) {
      const component = layout[blockIndex].component;
      const coefficients = mb.blocks[blockIndex];
      const analysis = analyzeBlock(coefficients, dcPredictors[component]);
      dcPredictors[component] = coefficients[0];
      dcFrequencies[analysis.dcSize] += 1;
      for (const event of analysis.acEvents) {
        acFrequencies[event.symbol] += 1;
      }
      blocks.push({ component, ...analysis });
    }
    analyzed.push({
      mode: mb.mode,
      mvx: mb.mvx ?? 0,
      mvy: mb.mvy ?? 0,
      blocks,
    });
  }
  return { analyzed, dcFrequencies, acFrequencies };
}

export function buildFrameHuffmanTables(dcFrequencies, acFrequencies) {
  const dcFreq = Uint32Array.from(dcFrequencies);
  const acFreq = Uint32Array.from(acFrequencies);
  dcFreq[0] += 1;
  let dcActive = 0;
  for (let i = 0; i < dcFreq.length; i += 1) {
    if (dcFreq[i] > 0) {
      dcActive += 1;
    }
  }
  if (dcActive < 2) {
    dcFreq[1] += 1;
  }
  acFreq[AC_EOB_SYMBOL] += 1;
  let acActive = 0;
  for (let i = 0; i < acFreq.length; i += 1) {
    if (acFreq[i] > 0) {
      acActive += 1;
    }
  }
  if (acActive < 2) {
    acFreq[0] += 1;
  }
  return {
    dc: HuffmanCode.fromFrequencies(dcFreq, FRAME_HUFFMAN_MAX_LENGTH),
    ac: HuffmanCode.fromFrequencies(acFreq, FRAME_HUFFMAN_MAX_LENGTH),
  };
}

export function writeFramePayload(frame) {
  const {
    type,
    quality,
    deblock = true,
    subsampling = '420',
    tableSet = 'jpeg',
    entropyMode = 'dynamic',
    mbCols,
    mbRows,
    macroblocks,
  } = frame;
  if (macroblocks.length !== mbCols * mbRows) {
    throw new RangeError(`expected ${mbCols * mbRows} macroblocks, got ${macroblocks.length}`);
  }
  const layout = macroblockLayout(subsampling);
  const { analyzed, dcFrequencies, acFrequencies } = analyzeMacroblocks(
    macroblocks, mbCols, layout,
  );
  const tables = entropyMode === 'static'
    ? buildStaticHuffmanTables()
    : buildFrameHuffmanTables(dcFrequencies, acFrequencies);
  const header = new ByteWriter();
  header.writeUint8(type);
  header.writeUint8(quality);
  let flags = 0;
  if (deblock) {
    flags |= 0x01;
  }
  if (entropyMode === 'static') {
    flags |= 0x02;
  }
  flags |= subsamplingId(subsampling) << 2;
  flags |= quantTableSetId(tableSet) << 4;
  header.writeUint8(flags);
  header.writeVarint(mbCols);
  header.writeVarint(mbRows);
  if (entropyMode !== 'static') {
    header.writeBytes(packNibbles(tables.dc.lengths));
    header.writeBytes(packNibbles(tables.ac.lengths));
  }
  const headerBytes = header.finish();
  const writer = new BitWriter();
  const mvField = new Array(macroblocks.length).fill(null);
  let modeBits = 0;
  let mvBits = 0;
  let dcBits = 0;
  let acBits = 0;
  let skipCount = 0;
  let intraCount = 0;
  let interCount = 0;
  for (let index = 0; index < analyzed.length; index += 1) {
    const mb = analyzed[index];
    const mbX = index % mbCols;
    const mbY = Math.floor(index / mbCols);
    if (type === FRAME_TYPE_P) {
      const before = writer.bitLength;
      writer.writeBits(mb.mode, 2);
      modeBits += writer.bitLength - before;
    }
    if (mb.mode === MB_MODE_SKIP) {
      skipCount += 1;
      mvField[index] = { mvx: 0, mvy: 0 };
      continue;
    }
    if (mb.mode === MB_MODE_INTRA) {
      intraCount += 1;
      mvField[index] = { mvx: 0, mvy: 0 };
    } else {
      interCount += 1;
      const predictor = predictMotionVectorFromField(mvField, mbCols, mbX, mbY);
      const before = writer.bitLength;
      writer.writeExpGolombSigned(mb.mvx - predictor.mvx);
      writer.writeExpGolombSigned(mb.mvy - predictor.mvy);
      mvBits += writer.bitLength - before;
      mvField[index] = { mvx: mb.mvx, mvy: mb.mvy };
    }
    for (const block of mb.blocks) {
      let before = writer.bitLength;
      tables.dc.encodeSymbol(writer, block.dcSize);
      if (block.dcSize > 0) {
        writer.writeBits(amplitudeToBits(block.dcDiff, block.dcSize), block.dcSize);
      }
      dcBits += writer.bitLength - before;
      before = writer.bitLength;
      for (const event of block.acEvents) {
        tables.ac.encodeSymbol(writer, event.symbol);
        if (event.size > 0) {
          writer.writeBits(amplitudeToBits(event.amplitude, event.size), event.size);
        }
      }
      acBits += writer.bitLength - before;
    }
  }
  const bodyBytes = writer.finish();
  const bytes = new Uint8Array(headerBytes.length + bodyBytes.length);
  bytes.set(headerBytes, 0);
  bytes.set(bodyBytes, headerBytes.length);
  return {
    bytes,
    stats: {
      headerBytes: headerBytes.length,
      bodyBytes: bodyBytes.length,
      totalBytes: bytes.length,
      modeBits,
      mvBits,
      dcBits,
      acBits,
      skipCount,
      intraCount,
      interCount,
      dcFrequencies,
      acFrequencies,
    },
  };
}

export function parseFrameHeader(bytes) {
  const reader = new ByteReader(bytes);
  const type = reader.readUint8();
  const quality = reader.readUint8();
  const flags = reader.readUint8();
  const mbCols = reader.readVarint();
  const mbRows = reader.readVarint();
  const entropyMode = (flags & 0x02) !== 0 ? 'static' : 'dynamic';
  let tables;
  if (entropyMode === 'static') {
    tables = buildStaticHuffmanTables();
  } else {
    const dcLengthBytes = Math.ceil(DC_ALPHABET_SIZE / 2);
    const acLengthBytes = Math.ceil(AC_ALPHABET_SIZE / 2);
    const dcLengths = unpackNibbles(bytes, DC_ALPHABET_SIZE, reader.position);
    reader.skip(dcLengthBytes);
    const acLengths = unpackNibbles(bytes, AC_ALPHABET_SIZE, reader.position);
    reader.skip(acLengthBytes);
    tables = {
      dc: new HuffmanCode(dcLengths),
      ac: new HuffmanCode(acLengths),
    };
  }
  return {
    type,
    quality,
    deblock: (flags & 0x01) !== 0,
    entropyMode,
    subsampling: subsamplingName((flags >> 2) & 0x03),
    tableSet: quantTableSetName((flags >> 4) & 0x03),
    mbCols,
    mbRows,
    tables,
    headerBytes: reader.position,
  };
}

export function readFramePayload(bytes) {
  const header = parseFrameHeader(bytes);
  const layout = macroblockLayout(header.subsampling);
  const body = bytes.subarray(header.headerBytes);
  const reader = new BitReader(body);
  const macroblocks = [];
  const mvField = new Array(header.mbCols * header.mbRows).fill(null);
  const dcPredictors = { y: 0, cb: 0, cr: 0 };
  for (let index = 0; index < header.mbCols * header.mbRows; index += 1) {
    const mbX = index % header.mbCols;
    const mbY = Math.floor(index / header.mbCols);
    if (mbX === 0) {
      dcPredictors.y = 0;
      dcPredictors.cb = 0;
      dcPredictors.cr = 0;
    }
    let mode = MB_MODE_INTRA;
    if (header.type === FRAME_TYPE_P) {
      mode = reader.readBits(2);
      if (mode > MB_MODE_INTER) {
        throw new RangeError(`invalid macroblock mode ${mode}`);
      }
    }
    if (mode === MB_MODE_SKIP) {
      mvField[index] = { mvx: 0, mvy: 0 };
      macroblocks.push({ mode, mvx: 0, mvy: 0, blocks: null });
      continue;
    }
    let mvx = 0;
    let mvy = 0;
    if (mode === MB_MODE_INTER) {
      const predictor = predictMotionVectorFromField(mvField, header.mbCols, mbX, mbY);
      mvx = predictor.mvx + reader.readExpGolombSigned();
      mvy = predictor.mvy + reader.readExpGolombSigned();
      mvField[index] = { mvx, mvy };
    } else {
      mvField[index] = { mvx: 0, mvy: 0 };
    }
    const blocks = [];
    for (let blockIndex = 0; blockIndex < layout.length; blockIndex += 1) {
      const component = layout[blockIndex].component;
      const coefficients = new Int16Array(64);
      const dcSize = header.tables.dc.decodeSymbol(reader);
      let dcDiff = 0;
      if (dcSize > 0) {
        dcDiff = bitsToAmplitude(reader.readBits(dcSize), dcSize);
      }
      coefficients[0] = dcPredictors[component] + dcDiff;
      dcPredictors[component] = coefficients[0];
      let position = 1;
      while (position < 64) {
        const symbol = header.tables.ac.decodeSymbol(reader);
        if (symbol === AC_EOB_SYMBOL) {
          break;
        }
        if (symbol === AC_ZRL_SYMBOL) {
          position += 16;
          if (position > 64) {
            throw new RangeError('AC run overruns block');
          }
          continue;
        }
        const parts = acSymbolParts(symbol);
        position += parts.run;
        if (position >= 64) {
          throw new RangeError('AC coefficient position overruns block');
        }
        const amplitude = bitsToAmplitude(reader.readBits(parts.size), parts.size);
        coefficients[position] = amplitude;
        position += 1;
      }
      blocks.push(coefficients);
    }
    macroblocks.push({ mode, mvx, mvy, blocks });
  }
  return { ...header, macroblocks, bitsRead: reader.position };
}

export function estimateMacroblockBits(mb, layout, tables, predictor = { mvx: 0, mvy: 0 }, dcPredictors = { y: 0, cb: 0, cr: 0 }) {
  if (mb.mode === MB_MODE_SKIP) {
    return 2;
  }
  let bits = 2;
  if (mb.mode === MB_MODE_INTER) {
    const dx = mb.mvx - predictor.mvx;
    const dy = mb.mvy - predictor.mvy;
    const mappedX = dx <= 0 ? -2 * dx : 2 * dx - 1;
    const mappedY = dy <= 0 ? -2 * dy : 2 * dy - 1;
    bits += 2 * Math.floor(Math.log2(mappedX + 1)) + 1;
    bits += 2 * Math.floor(Math.log2(mappedY + 1)) + 1;
  }
  const predictors = { ...dcPredictors };
  for (let blockIndex = 0; blockIndex < layout.length; blockIndex += 1) {
    const component = layout[blockIndex].component;
    const analysis = analyzeBlock(mb.blocks[blockIndex], predictors[component]);
    predictors[component] = mb.blocks[blockIndex][0];
    bits += tables.dc.lengths[analysis.dcSize] + analysis.dcSize;
    for (const event of analysis.acEvents) {
      bits += tables.ac.lengths[event.symbol] + event.size;
    }
  }
  return bits;
}

export function validateMacroblocks(macroblocks, mbCols, mbRows, layout, frameType) {
  const problems = [];
  if (macroblocks.length !== mbCols * mbRows) {
    problems.push(`macroblock count ${macroblocks.length} != ${mbCols * mbRows}`);
  }
  for (let i = 0; i < macroblocks.length; i += 1) {
    const mb = macroblocks[i];
    if (frameType === FRAME_TYPE_I && mb.mode !== MB_MODE_INTRA) {
      problems.push(`macroblock ${i} in I-frame is not intra`);
    }
    if (mb.mode === MB_MODE_SKIP) {
      if (mb.blocks !== null) {
        problems.push(`skipped macroblock ${i} carries blocks`);
      }
      continue;
    }
    if (!mb.blocks || mb.blocks.length !== layout.length) {
      problems.push(`macroblock ${i} has wrong block count`);
      continue;
    }
    for (let b = 0; b < mb.blocks.length; b += 1) {
      if (mb.blocks[b].length !== 64) {
        problems.push(`macroblock ${i} block ${b} has length ${mb.blocks[b].length}`);
      }
    }
    if (mb.mode === MB_MODE_INTER && (!Number.isInteger(mb.mvx) || !Number.isInteger(mb.mvy))) {
      problems.push(`macroblock ${i} has non-integer motion vector`);
    }
  }
  return problems;
}

export function summarizeMacroblocks(macroblocks) {
  let skip = 0;
  let intra = 0;
  let inter = 0;
  let nonZeroCoefficients = 0;
  let totalCoefficients = 0;
  let mvMagnitudeSum = 0;
  for (const mb of macroblocks) {
    if (mb.mode === MB_MODE_SKIP) {
      skip += 1;
      continue;
    }
    if (mb.mode === MB_MODE_INTRA) {
      intra += 1;
    } else {
      inter += 1;
      mvMagnitudeSum += Math.sqrt(mb.mvx * mb.mvx + mb.mvy * mb.mvy) / 2;
    }
    for (const block of mb.blocks) {
      for (let i = 0; i < 64; i += 1) {
        totalCoefficients += 1;
        if (block[i] !== 0) {
          nonZeroCoefficients += 1;
        }
      }
    }
  }
  return {
    total: macroblocks.length,
    skip,
    intra,
    inter,
    nonZeroCoefficients,
    coefficientDensity: totalCoefficients === 0 ? 0 : nonZeroCoefficients / totalCoefficients,
    meanMvMagnitude: inter === 0 ? 0 : mvMagnitudeSum / inter,
  };
}
