import { HpackError } from './errors.mjs';
import { HUFFMAN_CODES, HUFFMAN_EOS } from './hpack-huffman-table.mjs';

function buildDecodeTree() {
  const root = { child: [null, null], symbol: -1 };
  HUFFMAN_CODES.forEach(([code, length], symbol) => {
    let node = root;
    for (let bitIndex = length - 1; bitIndex >= 0; bitIndex -= 1) {
      const bit = (code >> bitIndex) & 1;
      if (node.symbol !== -1) {
        throw new HpackError('HPACK Huffman table is not prefix-free');
      }
      if (!node.child[bit]) {
        node.child[bit] = { child: [null, null], symbol: -1 };
      }
      node = node.child[bit];
    }
    if (node.symbol !== -1 || node.child[0] || node.child[1]) {
      throw new HpackError('HPACK Huffman table has a duplicate or prefix code');
    }
    node.symbol = symbol;
  });
  return root;
}

const DECODE_TREE = buildDecodeTree();

export function huffmanEncodedLength(input) {
  const bytes = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8');
  let bits = 0;
  for (const byte of bytes) {
    bits += HUFFMAN_CODES[byte][1];
  }
  return Math.ceil(bits / 8);
}

export function huffmanEncode(input) {
  const bytes = Buffer.isBuffer(input) || input instanceof Uint8Array
    ? Buffer.from(input)
    : Buffer.from(String(input), 'utf8');
  const out = [];
  let accumulator = 0;
  let accumulatorBits = 0;
  for (const byte of bytes) {
    const [code, length] = HUFFMAN_CODES[byte];
    accumulator = accumulator * 2 ** length + code;
    accumulatorBits += length;
    while (accumulatorBits >= 8) {
      const shift = accumulatorBits - 8;
      const outByte = Math.floor(accumulator / 2 ** shift) & 0xff;
      out.push(outByte);
      accumulator -= outByte * 2 ** shift;
      accumulatorBits -= 8;
    }
  }
  if (accumulatorBits > 0) {
    const paddingBits = 8 - accumulatorBits;
    const padding = 2 ** paddingBits - 1;
    out.push((accumulator * 2 ** paddingBits + padding) & 0xff);
  }
  return Buffer.from(out);
}

export function huffmanDecode(input) {
  const bytes = Buffer.isBuffer(input) ? input : Buffer.from(input);
  const out = [];
  let node = DECODE_TREE;
  let bitsSinceSymbol = 0;
  let paddingValue = 0;
  for (const byte of bytes) {
    for (let bitIndex = 7; bitIndex >= 0; bitIndex -= 1) {
      const bit = (byte >> bitIndex) & 1;
      node = node.child[bit];
      if (!node) {
        throw new HpackError('invalid HPACK Huffman code');
      }
      bitsSinceSymbol += 1;
      paddingValue = paddingValue * 2 + bit;
      if (node.symbol !== -1) {
        if (node.symbol === HUFFMAN_EOS) {
          throw new HpackError('HPACK Huffman EOS symbol in string literal');
        }
        out.push(node.symbol);
        node = DECODE_TREE;
        bitsSinceSymbol = 0;
        paddingValue = 0;
      }
    }
  }
  if (node !== DECODE_TREE) {
    if (bitsSinceSymbol >= 8) {
      throw new HpackError('HPACK Huffman padding is 8 bits or longer');
    }
    const expectedPadding = 2 ** bitsSinceSymbol - 1;
    if (paddingValue !== expectedPadding) {
      throw new HpackError('HPACK Huffman padding is not all ones (EOS prefix)');
    }
  }
  return Buffer.from(out);
}

export function huffmanDecodeString(input) {
  return huffmanDecode(input).toString('utf8');
}

export function validateHuffmanTable() {
  if (HUFFMAN_CODES.length !== 257) {
    throw new HpackError(`Huffman table has ${HUFFMAN_CODES.length} entries, expected 257`);
  }
  let kraft = 0;
  HUFFMAN_CODES.forEach(([code, length], symbol) => {
    if (!Number.isInteger(code) || code < 0 || code >= 2 ** length) {
      throw new HpackError(`Huffman code for symbol ${symbol} does not fit in ${length} bits`);
    }
    if (length < 5 || length > 30) {
      throw new HpackError(`Huffman code length for symbol ${symbol} is ${length}`);
    }
    kraft += 2 ** -length;
  });
  return { symbols: HUFFMAN_CODES.length, kraftSum: kraft, complete: Math.abs(kraft - 1) < 1e-12 };
}
