// Entropy coding: zigzag scan, run-length coding of AC coefficients, and
// length-limited canonical Huffman codes built with the package-merge
// algorithm. The codec builds fresh Huffman tables per frame from the real
// symbol frequencies (dynamic mode) or falls back to our own static model
// tables (static mode); both sides derive identical codes from code lengths.

import { BitReader, BitWriter } from './bitstream.mjs';
import { coefficientCategory } from './quant.mjs';

export function zigzagOrder(size = 8) {
  const order = [];
  for (let diagonal = 0; diagonal < size * 2 - 1; diagonal += 1) {
    const positions = [];
    for (let y = 0; y < size; y += 1) {
      const x = diagonal - y;
      if (x >= 0 && x < size) {
        positions.push(y * size + x);
      }
    }
    if (diagonal % 2 === 0) {
      positions.reverse();
    }
    for (const position of positions) {
      order.push(position);
    }
  }
  return Int32Array.from(order);
}

export const ZIGZAG_8X8 = zigzagOrder(8);

export function inverseZigzagOrder(size = 8) {
  const order = zigzagOrder(size);
  const inverse = new Int32Array(size * size);
  for (let i = 0; i < order.length; i += 1) {
    inverse[order[i]] = i;
  }
  return inverse;
}

export function blockToZigzag(block, size = 8) {
  const order = size === 8 ? ZIGZAG_8X8 : zigzagOrder(size);
  const out = new Int16Array(size * size);
  for (let i = 0; i < order.length; i += 1) {
    out[i] = block[order[i]];
  }
  return out;
}

export function zigzagToBlock(zigzag, size = 8) {
  const order = size === 8 ? ZIGZAG_8X8 : zigzagOrder(size);
  const out = new Int16Array(size * size);
  for (let i = 0; i < order.length; i += 1) {
    out[order[i]] = zigzag[i];
  }
  return out;
}

export function horizontalScanOrder(size = 8) {
  const order = new Int32Array(size * size);
  for (let i = 0; i < size * size; i += 1) {
    order[i] = i;
  }
  return order;
}

export function verticalScanOrder(size = 8) {
  const order = new Int32Array(size * size);
  let index = 0;
  for (let x = 0; x < size; x += 1) {
    for (let y = 0; y < size; y += 1) {
      order[index] = y * size + x;
      index += 1;
    }
  }
  return order;
}

export function encodeRunLength(values) {
  const pairs = [];
  let i = 0;
  while (i < values.length) {
    const value = values[i];
    let run = 1;
    while (i + run < values.length && values[i + run] === value && run < 255) {
      run += 1;
    }
    pairs.push({ value, run });
    i += run;
  }
  return pairs;
}

export function decodeRunLength(pairs) {
  let total = 0;
  for (const pair of pairs) {
    total += pair.run;
  }
  const out = new Int32Array(total);
  let position = 0;
  for (const pair of pairs) {
    for (let i = 0; i < pair.run; i += 1) {
      out[position] = pair.value;
      position += 1;
    }
  }
  return out;
}

export function encodeZeroRuns(coefficients) {
  const events = [];
  let run = 0;
  for (let i = 0; i < coefficients.length; i += 1) {
    if (coefficients[i] === 0) {
      run += 1;
      continue;
    }
    events.push({ run, value: coefficients[i] });
    run = 0;
  }
  return { events, trailingZeros: run };
}

export function decodeZeroRuns(events, totalLength, trailingZeros = 0) {
  const out = new Int16Array(totalLength);
  let position = 0;
  for (const event of events) {
    position += event.run;
    if (position >= totalLength) {
      throw new RangeError('zero-run decoding overruns block');
    }
    out[position] = event.value;
    position += 1;
  }
  if (position + trailingZeros > totalLength) {
    throw new RangeError('zero-run trailing zeros overrun block');
  }
  return out;
}

export const DC_ALPHABET_SIZE = 13;
export const AC_ALPHABET_SIZE = 178;
export const AC_EOB_SYMBOL = 176;
export const AC_ZRL_SYMBOL = 177;
export const MAX_HUFFMAN_CODE_LENGTH = 16;

export function acSymbolId(run, size) {
  if (run < 0 || run > 15) {
    throw new RangeError(`AC run must be in [0, 15], got ${run}`);
  }
  if (size < 1 || size > 11) {
    throw new RangeError(`AC size must be in [1, 11], got ${size}`);
  }
  return run * 11 + (size - 1);
}

export function acSymbolParts(symbol) {
  if (symbol === AC_EOB_SYMBOL) {
    return { run: 0, size: 0, eob: true, zrl: false };
  }
  if (symbol === AC_ZRL_SYMBOL) {
    return { run: 16, size: 0, eob: false, zrl: true };
  }
  if (symbol < 0 || symbol >= 176) {
    throw new RangeError(`invalid AC symbol ${symbol}`);
  }
  return {
    run: Math.floor(symbol / 11),
    size: (symbol % 11) + 1,
    eob: false,
    zrl: false,
  };
}

export function amplitudeToBits(value, size) {
  if (size === 0) {
    return 0;
  }
  if (value > 0) {
    return value;
  }
  return value - 1 + (1 << size);
}

export function bitsToAmplitude(bits, size) {
  if (size === 0) {
    return 0;
  }
  const threshold = 1 << (size - 1);
  if (bits >= threshold) {
    return bits;
  }
  return bits - (1 << size) + 1;
}

export function analyzeBlock(quantizedZigzag, dcPredictor) {
  const dcDiff = quantizedZigzag[0] - dcPredictor;
  const dcSize = coefficientCategory(dcDiff);
  const acEvents = [];
  let run = 0;
  for (let i = 1; i < 64; i += 1) {
    const value = quantizedZigzag[i];
    if (value === 0) {
      run += 1;
      continue;
    }
    while (run > 15) {
      acEvents.push({ symbol: AC_ZRL_SYMBOL, run: 16, size: 0, amplitude: 0 });
      run -= 16;
    }
    const size = coefficientCategory(value);
    acEvents.push({
      symbol: acSymbolId(run, size),
      run,
      size,
      amplitude: value,
    });
    run = 0;
  }
  const hasEob = run > 0;
  if (hasEob) {
    acEvents.push({ symbol: AC_EOB_SYMBOL, run: 0, size: 0, amplitude: 0 });
  }
  return { dcDiff, dcSize, acEvents, hasEob, trailingZeros: run };
}

export function shannonEntropy(frequencies) {
  let total = 0;
  for (let i = 0; i < frequencies.length; i += 1) {
    total += frequencies[i];
  }
  if (total === 0) {
    return 0;
  }
  let entropy = 0;
  for (let i = 0; i < frequencies.length; i += 1) {
    if (frequencies[i] === 0) {
      continue;
    }
    const p = frequencies[i] / total;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

export function packageMergeLengths(frequencies, maxLength = MAX_HUFFMAN_CODE_LENGTH) {
  const alphabetSize = frequencies.length;
  const lengths = new Uint8Array(alphabetSize);
  const active = [];
  for (let symbol = 0; symbol < alphabetSize; symbol += 1) {
    if (frequencies[symbol] > 0) {
      active.push({ weight: frequencies[symbol], symbols: [symbol] });
    }
  }
  if (active.length === 0) {
    return lengths;
  }
  if (active.length === 1) {
    lengths[active[0].symbols[0]] = 1;
    return lengths;
  }
  const byWeight = (a, b) => {
    if (a.weight !== b.weight) {
      return a.weight - b.weight;
    }
    return a.symbols[0] - b.symbols[0];
  };
  const leaves = [...active].sort(byWeight);
  let current = leaves;
  for (let level = 1; level < maxLength; level += 1) {
    const packages = [];
    for (let i = 0; i + 1 < current.length; i += 2) {
      packages.push({
        weight: current[i].weight + current[i + 1].weight,
        symbols: [...current[i].symbols, ...current[i + 1].symbols],
      });
    }
    current = [...leaves, ...packages].sort(byWeight);
  }
  const needed = 2 * active.length - 2;
  for (let i = 0; i < Math.min(needed, current.length); i += 1) {
    for (const symbol of current[i].symbols) {
      lengths[symbol] += 1;
    }
  }
  return lengths;
}

export function kraftSum(lengths) {
  let sum = 0;
  for (let i = 0; i < lengths.length; i += 1) {
    if (lengths[i] > 0) {
      sum += 2 ** (-lengths[i]);
    }
  }
  return sum;
}

export function canonicalCodesFromLengths(lengths) {
  const order = [];
  for (let symbol = 0; symbol < lengths.length; symbol += 1) {
    if (lengths[symbol] > 0) {
      order.push(symbol);
    }
  }
  order.sort((a, b) => {
    if (lengths[a] !== lengths[b]) {
      return lengths[a] - lengths[b];
    }
    return a - b;
  });
  const codes = new Int32Array(lengths.length).fill(-1);
  let code = 0;
  let previousLength = 0;
  for (const symbol of order) {
    const length = lengths[symbol];
    code <<= length - previousLength;
    codes[symbol] = code;
    code += 1;
    previousLength = length;
  }
  return codes;
}

export class HuffmanCode {
  constructor(lengths) {
    this.lengths = Uint8Array.from(lengths);
    this.codes = canonicalCodesFromLengths(this.lengths);
    this.alphabetSize = this.lengths.length;
    this.maxLength = 0;
    for (let i = 0; i < this.lengths.length; i += 1) {
      if (this.lengths[i] > this.maxLength) {
        this.maxLength = this.lengths[i];
      }
    }
    this.decodeTree = this.buildDecodeTree();
  }

  static fromFrequencies(frequencies, maxLength = MAX_HUFFMAN_CODE_LENGTH) {
    const lengths = packageMergeLengths(frequencies, maxLength);
    return new HuffmanCode(lengths);
  }

  buildDecodeTree() {
    const nodes = [{ child: [-1, -1], symbol: -1 }];
    for (let symbol = 0; symbol < this.alphabetSize; symbol += 1) {
      const length = this.lengths[symbol];
      if (length === 0) {
        continue;
      }
      const code = this.codes[symbol];
      let nodeIndex = 0;
      for (let depth = length - 1; depth >= 0; depth -= 1) {
        const bit = (code >> depth) & 1;
        if (nodes[nodeIndex].child[bit] === -1) {
          nodes[nodeIndex].child[bit] = nodes.length;
          nodes.push({ child: [-1, -1], symbol: -1 });
        }
        nodeIndex = nodes[nodeIndex].child[bit];
      }
      nodes[nodeIndex].symbol = symbol;
    }
    return nodes;
  }

  encodeSymbol(writer, symbol) {
    const length = this.lengths[symbol];
    if (!length) {
      throw new RangeError(`symbol ${symbol} has no Huffman code`);
    }
    writer.writeBits(this.codes[symbol], length);
  }

  decodeSymbol(reader) {
    let nodeIndex = 0;
    for (let depth = 0; depth < this.maxLength; depth += 1) {
      const bit = reader.readBit();
      nodeIndex = this.decodeTree[nodeIndex].child[bit];
      if (nodeIndex === -1) {
        throw new RangeError('invalid Huffman code in bitstream');
      }
      const symbol = this.decodeTree[nodeIndex].symbol;
      if (symbol !== -1) {
        return symbol;
      }
    }
    throw new RangeError('Huffman code exceeds maximum length');
  }

  averageCodeLength(frequencies) {
    let total = 0;
    let weighted = 0;
    for (let i = 0; i < frequencies.length; i += 1) {
      total += frequencies[i];
      weighted += frequencies[i] * this.lengths[i];
    }
    return total === 0 ? 0 : weighted / total;
  }

  estimatedBits(frequencies) {
    let bits = 0;
    for (let i = 0; i < frequencies.length; i += 1) {
      bits += frequencies[i] * this.lengths[i];
    }
    return bits;
  }

  describe(symbol) {
    const length = this.lengths[symbol];
    if (!length) {
      return null;
    }
    return {
      symbol,
      length,
      code: this.codes[symbol],
      binary: this.codes[symbol].toString(2).padStart(length, '0'),
    };
  }
}

export function encodeSymbolsHuffman(symbols, frequencies = null) {
  const alphabetSize = frequencies
    ? frequencies.length
    : Math.max(...symbols, 0) + 1;
  const freq = frequencies ? Uint32Array.from(frequencies) : new Uint32Array(alphabetSize);
  if (!frequencies) {
    for (const symbol of symbols) {
      freq[symbol] += 1;
    }
  }
  const code = HuffmanCode.fromFrequencies(freq);
  const writer = new BitWriter();
  for (const symbol of symbols) {
    code.encodeSymbol(writer, symbol);
  }
  return { bytes: writer.finish(), bitLength: writer.bitLength, code, frequencies: freq };
}

export function decodeSymbolsHuffman(bytes, bitLength, code, count) {
  const reader = new BitReader(bytes, bitLength);
  const symbols = new Int32Array(count);
  for (let i = 0; i < count; i += 1) {
    symbols[i] = code.decodeSymbol(reader);
  }
  return symbols;
}

export function staticDcFrequencies() {
  const frequencies = new Uint32Array(DC_ALPHABET_SIZE);
  const model = [420, 380, 300, 210, 130, 80, 45, 24, 12, 6, 3, 1, 1];
  for (let i = 0; i < DC_ALPHABET_SIZE; i += 1) {
    frequencies[i] = model[i];
  }
  return frequencies;
}

export function staticAcFrequencies() {
  const frequencies = new Uint32Array(AC_ALPHABET_SIZE);
  for (let run = 0; run < 16; run += 1) {
    for (let size = 1; size <= 11; size += 1) {
      const runDecay = 1 / (1 + run * 0.85);
      const sizeDecay = 1 / (1 + (size - 1) * 1.35);
      const base = run === 0 && size === 1 ? 2600 : 1500;
      frequencies[acSymbolId(run, size)] = Math.max(1, Math.round(base * runDecay * sizeDecay));
    }
  }
  frequencies[AC_EOB_SYMBOL] = 5200;
  frequencies[AC_ZRL_SYMBOL] = 90;
  return frequencies;
}

export function buildStaticHuffmanTables() {
  return {
    dc: HuffmanCode.fromFrequencies(staticDcFrequencies()),
    ac: HuffmanCode.fromFrequencies(staticAcFrequencies()),
  };
}

export function buildDynamicHuffmanTables(dcFrequencies, acFrequencies) {
  const dcFreq = Uint32Array.from(dcFrequencies);
  const acFreq = Uint32Array.from(acFrequencies);
  dcFreq[0] += 1;
  if (dcFreq.every((value, index) => index === 0 || value === 0)) {
    dcFreq[1] += 1;
  }
  acFreq[AC_EOB_SYMBOL] += 1;
  if (acFreq.every((value, index) => index === AC_EOB_SYMBOL || value === 0)) {
    acFreq[acSymbolId(0, 1)] += 1;
  }
  return {
    dc: HuffmanCode.fromFrequencies(dcFreq),
    ac: HuffmanCode.fromFrequencies(acFreq),
    dcFrequencies: dcFreq,
    acFrequencies: acFreq,
  };
}

export function encodeRice(writer, value, parameter) {
  if (!Number.isInteger(value) || value < 0) {
    throw new RangeError(`Rice coding needs a non-negative integer, got ${value}`);
  }
  const quotient = Math.floor(value / (1 << parameter));
  writer.writeUnary(quotient);
  if (parameter > 0) {
    writer.writeBits(value & ((1 << parameter) - 1), parameter);
  }
}

export function decodeRice(reader, parameter) {
  const quotient = reader.readUnary();
  const remainder = parameter > 0 ? reader.readBits(parameter) : 0;
  return (quotient << parameter) | remainder;
}

export function encodeSignedRice(writer, value, parameter) {
  const mapped = value >= 0 ? value * 2 : -value * 2 - 1;
  encodeRice(writer, mapped, parameter);
}

export function decodeSignedRice(reader, parameter) {
  const mapped = decodeRice(reader, parameter);
  return mapped % 2 === 0 ? mapped / 2 : -(mapped + 1) / 2;
}

export function chooseRiceParameter(values) {
  if (values.length === 0) {
    return 0;
  }
  let sum = 0;
  for (const value of values) {
    sum += Math.abs(value);
  }
  const mean = sum / values.length;
  if (mean < 1) {
    return 0;
  }
  return Math.min(10, Math.max(0, Math.round(Math.log2(mean))));
}

export function frequencyTable(values, alphabetSize) {
  const frequencies = new Uint32Array(alphabetSize);
  for (const value of values) {
    if (value >= 0 && value < alphabetSize) {
      frequencies[value] += 1;
    }
  }
  return frequencies;
}

export function mergeFrequencies(a, b) {
  const length = Math.max(a.length, b.length);
  const out = new Uint32Array(length);
  for (let i = 0; i < length; i += 1) {
    out[i] = (a[i] ?? 0) + (b[i] ?? 0);
  }
  return out;
}
