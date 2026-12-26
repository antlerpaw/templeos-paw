import assert from 'node:assert/strict';
import test from 'node:test';

import {
  AC_EOB_SYMBOL,
  BitReader,
  BitWriter,
  ByteReader,
  ByteWriter,
  HuffmanCode,
  VideoDecoder,
  VideoEncoder,
  acSymbolId,
  acSymbolParts,
  amplitudeToBits,
  analyzeBlock,
  bitsToAmplitude,
  blockSad,
  blockToZigzag,
  buildStaticHuffmanTables,
  chromaDimensions,
  containerStats,
  crc32,
  createPlane,
  dct8x8,
  decodeFrameAt,
  decodeRunLength,
  decodeStillImage,
  decodeVideo,
  deblockPlane,
  blockinessMetric,
  encodeRunLength,
  encodeStillImage,
  encodeVideo,
  estimateSubsamplingSavings,
  extractBlock,
  findKeyframeBefore,
  frameDifference,
  getQuantTable,
  idct8x8,
  inspectVideo,
  isPawContainer,
  isSceneCut,
  kraftSum,
  macroblockLayout,
  paddedDimensions,
  parseContainer,
  planePsnr,
  planesToRgba,
  psnrFromMse,
  qualityScaleFactor,
  quantizeBlock,
  dequantizeBlock,
  readFramePayload,
  rgbaPsnr,
  rgbaToPlanes,
  rgbToYcbcrPixel,
  searchMotion,
  staticAcFrequencies,
  subsampleChroma420,
  upsampleChroma420,
  validateContainer,
  writeFramePayload,
  ycbcrToRgbPixel,
  zigzagOrder,
  zigzagToBlock,
  FRAME_TYPE_I,
  MB_MODE_INTRA,
} from '../src/codec/index.mjs';

function makeFrame(t, width = 64, height = 64) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      data[i] = 40 + x * 2;
      data[i + 1] = 50 + y * 2;
      data[i + 2] = 120 + Math.floor((x + y) / 2);
      data[i + 3] = 255;
      const squareX = 8 + t * 4;
      const squareY = 20;
      if (x >= squareX && x < squareX + 16 && y >= squareY && y < squareY + 16) {
        data[i] = 235;
        data[i + 1] = 90;
        data[i + 2] = 70;
      }
    }
  }
  return { data, width, height };
}

function makeSequence(count, width = 64, height = 64) {
  const frames = [];
  for (let t = 0; t < count; t += 1) {
    frames.push(makeFrame(t, width, height));
  }
  return frames;
}

test('RGB <-> YCbCr pixel roundtrip is near lossless', () => {
  const samples = [
    [0, 0, 0],
    [255, 255, 255],
    [240, 80, 60],
    [12, 200, 90],
    [128, 128, 128],
  ];
  for (const [r, g, b] of samples) {
    const [y, cb, cr] = rgbToYcbcrPixel(r, g, b);
    assert.ok(y >= 0 && y <= 255, `Y out of range: ${y}`);
    assert.ok(cb >= 0 && cb <= 255, `Cb out of range: ${cb}`);
    assert.ok(cr >= 0 && cr <= 255, `Cr out of range: ${cr}`);
    const [rr, gg, bb] = ycbcrToRgbPixel(y, cb, cr);
    assert.ok(Math.abs(rr - r) < 1.5);
    assert.ok(Math.abs(gg - g) < 1.5);
    assert.ok(Math.abs(bb - b) < 1.5);
  }
  const [yLimited] = rgbToYcbcrPixel(255, 255, 255, { fullRange: false });
  assert.ok(Math.abs(yLimited - 235) < 1);
});

test('4:2:0 chroma subsampling quarters chroma and upsamples back', () => {
  assert.deepEqual(chromaDimensions(64, 48, '420'), { width: 32, height: 24 });
  assert.deepEqual(chromaDimensions(64, 48, '422'), { width: 32, height: 48 });
  const savings = estimateSubsamplingSavings(64, 64, '420');
  assert.equal(savings.totalSamples, 64 * 64 * 1.5);
  assert.ok(savings.savedFraction > 0.49);
  const plane = createPlane(16, 16, 0, Float64Array);
  for (let y = 0; y < 16; y += 1) {
    for (let x = 0; x < 16; x += 1) {
      plane.data[y * 16 + x] = 100 + x + y;
    }
  }
  const subsampled = subsampleChroma420(plane);
  assert.equal(subsampled.width, 8);
  assert.equal(subsampled.height, 8);
  const restored = upsampleChroma420(subsampled, 16, 16);
  assert.ok(planePsnr(plane, restored) > 35);
  const frame = makeFrame(0);
  const planes = rgbaToPlanes(frame.data, 64, 64, { subsampling: '420' });
  assert.equal(planes.cb.width, 32);
  const rgba = planesToRgba(planes, 64, 64, { subsampling: '420' });
  assert.ok(rgbaPsnr(frame.data, rgba) > 30);
});

test('DCT 8x8 followed by IDCT reconstructs the block', () => {
  const block = new Float64Array(64);
  for (let y = 0; y < 8; y += 1) {
    for (let x = 0; x < 8; x += 1) {
      block[y * 8 + x] = Math.sin(x * 0.7) * 40 + Math.cos(y * 0.5) * 30 + x * y;
    }
  }
  const coefficients = dct8x8(block);
  const restored = idct8x8(coefficients);
  for (let i = 0; i < 64; i += 1) {
    assert.ok(Math.abs(restored[i] - block[i]) < 1e-9);
  }
  const constant = new Float64Array(64).fill(16);
  const constantCoefficients = dct8x8(constant);
  assert.ok(Math.abs(constantCoefficients[0] - 128) < 1e-9);
  for (let i = 1; i < 64; i += 1) {
    assert.ok(Math.abs(constantCoefficients[i]) < 1e-9);
  }
});

test('quantization tables scale with quality and quantize sanely', () => {
  assert.ok(qualityScaleFactor(25) > qualityScaleFactor(75));
  const lowQuality = getQuantTable('y', 30);
  const highQuality = getQuantTable('y', 95);
  for (let i = 0; i < 64; i += 1) {
    assert.ok(highQuality[i] <= lowQuality[i]);
    assert.ok(highQuality[i] >= 1);
  }
  const coefficients = dct8x8(new Float64Array(64).fill(32));
  const quantized = quantizeBlock(coefficients, highQuality);
  const dequantized = dequantizeBlock(quantized, highQuality);
  assert.ok(Math.abs(dequantized[0] - coefficients[0]) <= highQuality[0] / 2 + 1);
});

test('zigzag scan is a permutation and inverts', () => {
  const order = zigzagOrder(8);
  assert.equal(new Set(order).size, 64);
  assert.deepEqual([...order].slice(0, 6), [0, 1, 8, 16, 9, 2]);
  const block = new Int16Array(64);
  for (let i = 0; i < 64; i += 1) {
    block[i] = i - 32;
  }
  const restored = zigzagToBlock(blockToZigzag(block));
  assert.deepEqual([...restored], [...block]);
});

test('RLE and AC symbol mapping roundtrip', () => {
  const values = [0, 0, 0, 5, 5, -3, 0, 0, 9];
  assert.deepEqual([...decodeRunLength(encodeRunLength(values))], values);
  for (const run of [0, 1, 7, 15]) {
    for (const size of [1, 3, 10, 11]) {
      const parts = acSymbolParts(acSymbolId(run, size));
      assert.equal(parts.run, run);
      assert.equal(parts.size, size);
    }
  }
  for (const value of [-2047, -100, -1, 1, 63, 1024]) {
    const size = Math.floor(Math.log2(Math.abs(value))) + 1;
    assert.equal(bitsToAmplitude(amplitudeToBits(value, size), size), value);
  }
  const block = new Int16Array(64);
  block[0] = 40;
  block[1] = -3;
  block[20] = 2;
  const analysis = analyzeBlock(block, 38);
  assert.equal(analysis.dcDiff, 2);
  assert.equal(analysis.acEvents.at(-1).symbol, AC_EOB_SYMBOL);
});

test('Huffman codes are complete, length limited and roundtrip', () => {
  const frequencies = staticAcFrequencies();
  const code = HuffmanCode.fromFrequencies(frequencies, 15);
  assert.ok(Math.abs(kraftSum(code.lengths) - 1) < 1e-9);
  assert.ok(code.maxLength <= 15);
  assert.ok(code.lengths[AC_EOB_SYMBOL] <= 3);
  const symbols = [0, 0, 1, 5, AC_EOB_SYMBOL, 42, 42, 177, 3];
  const writer = new BitWriter();
  for (const symbol of symbols) {
    code.encodeSymbol(writer, symbol);
  }
  const reader = new BitReader(writer.finish(), writer.bitLength);
  const decoded = symbols.map(() => code.decodeSymbol(reader));
  assert.deepEqual(decoded, symbols);
  const tables = buildStaticHuffmanTables();
  assert.ok(Math.abs(kraftSum(tables.dc.lengths) - 1) < 1e-9);
});

test('bitstream Exp-Golomb, varint and CRC primitives', () => {
  const writer = new BitWriter();
  const unsigned = [0, 1, 2, 5, 63, 1000];
  const signed = [0, -1, 1, -17, 42, -1000];
  for (const value of unsigned) {
    writer.writeExpGolombUnsigned(value);
  }
  for (const value of signed) {
    writer.writeExpGolombSigned(value);
  }
  writer.writeBits(0xabc, 12);
  const reader = new BitReader(writer.finish(), writer.bitLength);
  assert.deepEqual(unsigned.map(() => reader.readExpGolombUnsigned()), unsigned);
  assert.deepEqual(signed.map(() => reader.readExpGolombSigned()), signed);
  assert.equal(reader.readBits(12), 0xabc);
  const byteWriter = new ByteWriter();
  byteWriter.writeVarint(300);
  byteWriter.writeZigzagVarint(-12345);
  byteWriter.writeUint32LE(0xdeadbeef);
  const byteReader = new ByteReader(byteWriter.finish());
  assert.equal(byteReader.readVarint(), 300);
  assert.equal(byteReader.readZigzagVarint(), -12345);
  assert.equal(byteReader.readUint32LE(), 0xdeadbeef);
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
});

test('motion estimation finds a known block displacement', () => {
  const reference = createPlane(64, 64, 0, Float64Array);
  for (let y = 0; y < 64; y += 1) {
    for (let x = 0; x < 64; x += 1) {
      reference.data[y * 64 + x] = 60 + x + y * 0.5;
      if (x >= 24 && x < 36 && y >= 24 && y < 36) {
        reference.data[y * 64 + x] = 230;
      }
      if (x >= 40 && x < 46 && y >= 10 && y < 22) {
        reference.data[y * 64 + x] = 20;
      }
    }
  }
  const currentBlock = extractBlock(reference, 20, 20, 16, 16);
  let fullChecked = 0;
  for (const algorithm of ['full', 'three-step', 'diamond', 'hierarchical']) {
    const result = searchMotion(currentBlock, reference, 16, 16, {
      algorithm,
      searchRange: 12,
    });
    assert.equal(result.mvx, 4, `${algorithm} mvx`);
    assert.equal(result.mvy, 4, `${algorithm} mvy`);
    assert.equal(blockSad(currentBlock, reference, 16 + result.mvx, 16 + result.mvy), 0);
    if (algorithm === 'full') {
      fullChecked = result.checked;
    } else {
      assert.ok(result.checked < fullChecked, `${algorithm} should check fewer candidates`);
    }
  }
});

test('frame payload syntax roundtrips macroblocks exactly', () => {
  const layout = macroblockLayout('420');
  assert.equal(layout.length, 6);
  assert.equal(macroblockLayout('444').length, 12);
  const dims = paddedDimensions(50, 38, '420');
  assert.deepEqual([dims.mbCols, dims.mbRows, dims.yWidth, dims.chromaWidth], [4, 3, 64, 32]);
  const macroblocks = [];
  for (let mb = 0; mb < 4; mb += 1) {
    const blocks = layout.map((_, blockIndex) => {
      const coefficients = new Int16Array(64);
      coefficients[0] = 30 + mb * 3 + blockIndex;
      coefficients[1] = mb - 1;
      coefficients[9] = blockIndex === 0 ? 4 : 0;
      return coefficients;
    });
    macroblocks.push({ mode: MB_MODE_INTRA, mvx: 0, mvy: 0, blocks });
  }
  const { bytes } = writeFramePayload({
    type: FRAME_TYPE_I,
    quality: 85,
    deblock: true,
    subsampling: '420',
    mbCols: 2,
    mbRows: 2,
    macroblocks,
  });
  const parsed = readFramePayload(bytes);
  assert.equal(parsed.type, FRAME_TYPE_I);
  assert.equal(parsed.quality, 85);
  for (let mb = 0; mb < 4; mb += 1) {
    for (let b = 0; b < layout.length; b += 1) {
      assert.deepEqual([...parsed.macroblocks[mb].blocks[b]], [...macroblocks[mb].blocks[b]]);
    }
  }
});

test('still image roundtrip has sensible PSNR and compresses', () => {
  const frame = makeFrame(0);
  const still = encodeStillImage(frame.data, 64, 64, { quality: 90 });
  assert.ok(still.psnr > 30, `still PSNR ${still.psnr}`);
  assert.ok(still.payload.length < 64 * 64 * 4 / 4);
  const decoded = decodeStillImage(still.payload, 64, 64);
  assert.ok(rgbaPsnr(frame.data, decoded.data) > 30);
});

test('video roundtrip: GOP keyframes, P-frames, PSNR and compression', () => {
  const frames = makeSequence(6);
  const encoded = encodeVideo(frames, { quality: 88, gopSize: 4, fps: 30 });
  assert.ok(isPawContainer(encoded.bytes));
  assert.deepEqual(
    encoded.frameResults.map((result) => result.typeName),
    ['I', 'P', 'P', 'P', 'I', 'P'],
  );
  const rawBytes = 64 * 64 * 4 * frames.length;
  assert.ok(encoded.bytes.length < rawBytes / 8, `container ${encoded.bytes.length} vs raw ${rawBytes}`);
  assert.ok(encoded.stats.averagePsnr > 30);
  assert.ok(encoded.stats.minPsnr > 28);
  const pFrame = encoded.frameResults[1];
  assert.ok(pFrame.macroblocks.skip > 0, 'static background should skip macroblocks');
  assert.ok(pFrame.macroblocks.inter > 0, 'moving square should use inter macroblocks');
  assert.ok(pFrame.payload.length < encoded.frameResults[0].payload.length);
  const decoded = decodeVideo(encoded.bytes);
  assert.equal(decoded.frames.length, 6);
  assert.equal(decoded.width, 64);
  for (let i = 0; i < frames.length; i += 1) {
    const psnr = rgbaPsnr(frames[i].data, decoded.frames[i].data);
    assert.ok(psnr > 28, `frame ${i} PSNR ${psnr}`);
  }
  const validation = validateContainer(encoded.bytes);
  assert.equal(validation.valid, true, validation.problems.join('; '));
  const info = inspectVideo(encoded.bytes);
  assert.equal(info.frameTypes, 'IPPPIP');
  assert.deepEqual(info.keyframes, [0, 4]);
  const container = parseContainer(encoded.bytes);
  assert.equal(findKeyframeBefore(container, 3), 0);
  assert.equal(findKeyframeBefore(container, 5), 4);
  const stats = containerStats(container);
  assert.ok(stats.compressionRatio > 8);
  assert.ok(stats.bitsPerPixel < 2);
});

test('seeking decodes from the nearest keyframe', () => {
  const frames = makeSequence(8);
  const encoded = encodeVideo(frames, { quality: 88, gopSize: 4 });
  const seeked = decodeFrameAt(encoded.bytes, 6);
  assert.equal(seeked.keyframeIndex, 4);
  assert.equal(seeked.framesDecodedForSeek, 3);
  const sequential = decodeVideo(encoded.bytes).frames[6];
  assert.deepEqual([...seeked.data], [...sequential.data]);
});

test('scene cut forces a keyframe inside a GOP', () => {
  const frames = makeSequence(2);
  const cut = makeFrame(0);
  for (let i = 0; i < cut.data.length; i += 4) {
    cut.data[i] = 15;
    cut.data[i + 1] = 210;
    cut.data[i + 2] = 225;
  }
  frames.push(cut);
  const encoded = encodeVideo(frames, { quality: 85, gopSize: 30 });
  assert.equal(encoded.frameResults[2].typeName, 'I');
  assert.equal(encoded.frameResults[2].reason, 'scene-cut');
});

test('odd dimensions and alternative modes roundtrip', () => {
  const frames = makeSequence(3, 50, 38);
  const optionSets = [
    { subsampling: '444' },
    { subsampling: '422' },
    { entropyMode: 'static' },
    { halfPel: true },
    { searchAlgorithm: 'diamond' },
    { searchAlgorithm: 'three-step' },
    { deblock: false },
    { tableSet: 'detail' },
    { quality: 55 },
  ];
  for (const options of optionSets) {
    const encoded = encodeVideo(frames, { quality: 85, ...options });
    const decoded = decodeVideo(encoded.bytes);
    assert.equal(decoded.frames.length, 3);
    for (let i = 0; i < 3; i += 1) {
      const psnr = rgbaPsnr(frames[i].data, decoded.frames[i].data);
      assert.ok(psnr > 24, `${JSON.stringify(options)} frame ${i} PSNR ${psnr}`);
    }
    assert.ok(encoded.bytes.length < 50 * 38 * 4 * 3);
  }
});

test('higher quality gives higher PSNR and larger files', () => {
  const frames = makeSequence(2);
  const low = encodeVideo(frames, { quality: 40, subsampling: '444' });
  const high = encodeVideo(frames, { quality: 95, subsampling: '444' });
  assert.ok(high.stats.averagePsnr > low.stats.averagePsnr + 5);
  assert.ok(high.bytes.length > low.bytes.length);
});

test('PSNR, frame differencing and scene-cut metrics behave', () => {
  assert.equal(psnrFromMse(0), Infinity);
  assert.ok(Math.abs(psnrFromMse(65025) - 0) < 1e-9);
  const a = createPlane(16, 16, 100, Float64Array);
  const b = createPlane(16, 16, 110, Float64Array);
  assert.ok(Math.abs(planePsnr(a, b) - psnrFromMse(100)) < 1e-9);
  const difference = frameDifference(b, a);
  assert.equal(difference.meanAbsolute, 10);
  assert.equal(difference.changedFraction, 1);
  assert.equal(isSceneCut(a, a), false);
  const c = createPlane(16, 16, 240, Float64Array);
  assert.equal(isSceneCut(c, a), true);
});

test('deblocking reduces block-boundary steps', () => {
  const plane = createPlane(32, 32, 0, Float64Array);
  for (let y = 0; y < 32; y += 1) {
    for (let x = 0; x < 32; x += 1) {
      const blockIndex = Math.floor(x / 8) + Math.floor(y / 8) * 4;
      plane.data[y * 32 + x] = 110 + blockIndex * 3 + x * 0.2;
    }
  }
  const before = blockinessMetric(plane);
  const filtered = deblockPlane(plane, { strength: 1.5 });
  const after = blockinessMetric(filtered);
  assert.ok(after.boundaryMean <= before.boundaryMean);
});

test('encoder and decoder classes stream frame by frame', () => {
  const encoder = new VideoEncoder({ width: 64, height: 64, quality: 88, gopSize: 3 });
  const frames = makeSequence(4);
  const payloads = frames.map((frame) => encoder.encodeFrame(frame.data));
  assert.deepEqual(payloads.map((result) => result.typeName), ['I', 'P', 'P', 'I']);
  const decoder = new VideoDecoder({ width: 64, height: 64 });
  for (let i = 0; i < frames.length; i += 1) {
    const decoded = decoder.decodePayload(payloads[i].payload);
    assert.ok(rgbaPsnr(frames[i].data, decoded.data) > 28);
  }
  assert.equal(encoder.stats.framesEncoded, 4);
  assert.equal(decoder.framesDecoded, 4);
});
