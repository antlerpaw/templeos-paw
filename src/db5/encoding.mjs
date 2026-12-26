import { compareValues, estimateValueBytes } from './types.mjs';
export function zigzagEncode(n) {
  return ((n << 1) ^ (n >> 31)) >>> 0;
}
export function zigzagDecode(n) {
  return (n >>> 1) ^ -(n & 1);
}
export function encodeVarint(n, out = []) {
  let v = n >>> 0;
  if (n > 0xffffffff) {
    let big = BigInt(n);
    while (big >= 128n) {
      out.push(Number(big & 127n) | 128);
      big >>= 7n;
    }
    out.push(Number(big));
    return out;
  }
  while (v >= 128) {
    out.push((v & 127) | 128);
    v >>>= 7;
  }
  out.push(v);
  return out;
}
export function decodeVarint(bytes, offset = 0) {
  let result = 0n;
  let shift = 0n;
  let i = offset;
  while (i < bytes.length) {
    const b = bytes[i++];
    result |= BigInt(b & 127) << shift;
    if ((b & 128) === 0) return { value: Number(result), next: i };
    shift += 7n;
    if (shift > 63n) throw new Error('varint too long');
  }
  throw new Error('truncated varint');
}
export function encodeVarints(numbers) {
  const out = [];
  for (const n of numbers) encodeVarint(n, out);
  return Uint8Array.from(out);
}
export function decodeVarints(bytes, count) {
  const out = new Array(count);
  let offset = 0;
  for (let i = 0; i < count; i++) {
    const r = decodeVarint(bytes, offset);
    out[i] = r.value;
    offset = r.next;
  }
  return out;
}
export function bitsNeeded(maxValue) {
  if (maxValue <= 0) return 0;
  let bits = 0;
  let v = maxValue;
  while (v > 0) {
    bits++;
    v = Math.floor(v / 2);
  }
  return bits;
}
export function bitpack(values, width) {
  if (width === 0) return new Uint8Array(0);
  const bytes = new Uint8Array(Math.ceil((values.length * width) / 8));
  let bitPos = 0;
  for (let i = 0; i < values.length; i++) {
    let v = values[i];
    let remaining = width;
    while (remaining > 0) {
      const byteIdx = Math.floor(bitPos / 8);
      const bitOff = bitPos % 8;
      const take = Math.min(remaining, 8 - bitOff);
      const mask = (1 << take) - 1;
      bytes[byteIdx] |= (v & mask) << bitOff;
      v >>>= take;
      remaining -= take;
      bitPos += take;
    }
  }
  return bytes;
}
export function bitunpack(bytes, width, count) {
  const out = new Uint32Array(count);
  if (width === 0) return out;
  let bitPos = 0;
  for (let i = 0; i < count; i++) {
    let v = 0;
    let got = 0;
    while (got < width) {
      const byteIdx = Math.floor(bitPos / 8);
      const bitOff = bitPos % 8;
      const take = Math.min(width - got, 8 - bitOff);
      const mask = (1 << take) - 1;
      v |= ((bytes[byteIdx] >> bitOff) & mask) << got;
      got += take;
      bitPos += take;
    }
    out[i] = v >>> 0;
  }
  return out;
}
export function encodePlain(values) {
  return { encoding: 'plain', values: values.slice(), length: values.length };
}
export function decodePlain(enc) {
  return enc.values.slice();
}
export function encodeDictionary(values) {
  const dict = [];
  const index = new Map();
  const codes = new Uint32Array(values.length);
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    let code = index.get(v);
    if (code === undefined) {
      code = dict.length;
      dict.push(v);
      index.set(v, code);
    }
    codes[i] = code;
  }
  const width = bitsNeeded(Math.max(0, dict.length - 1));
  const packed = bitpack(codes, width);
  return { encoding: 'dictionary', dictionary: dict, codes, packed, width, length: values.length };
}
export function decodeDictionary(enc) {
  const codes = enc.codes ?? bitunpack(enc.packed, enc.width, enc.length);
  const out = new Array(enc.length);
  for (let i = 0; i < enc.length; i++) out[i] = enc.dictionary[codes[i]];
  return out;
}
export function dictionaryCode(enc, value) {
  const idx = enc.dictionary.indexOf(value);
  return idx === -1 ? null : idx;
}
export function encodeRle(values) {
  const runs = [];
  for (const v of values) {
    const last = runs[runs.length - 1];
    if (last && last.value === v) last.count++;
    else runs.push({ value: v, count: 1 });
  }
  return { encoding: 'rle', runs, length: values.length };
}
export function decodeRle(enc) {
  const out = new Array(enc.length);
  let pos = 0;
  for (const run of enc.runs) {
    for (let i = 0; i < run.count; i++) out[pos++] = run.value;
  }
  return out;
}
export function encodeDelta(values) {
  if (values.length === 0) return { encoding: 'delta', first: 0, deltas: new Uint8Array(0), length: 0 };
  const raw = [];
  for (let i = 1; i < values.length; i++) raw.push(zigzagEncode(values[i] - values[i - 1]));
  return { encoding: 'delta', first: values[0], deltas: encodeVarints(raw), length: values.length };
}
export function decodeDelta(enc) {
  if (enc.length === 0) return [];
  const out = new Array(enc.length);
  out[0] = enc.first;
  const raw = decodeVarints(enc.deltas, enc.length - 1);
  for (let i = 1; i < enc.length; i++) out[i] = out[i - 1] + zigzagDecode(raw[i - 1]);
  return out;
}
export function encodeDeltaOfDelta(values) {
  if (values.length < 2) return { encoding: 'delta2', first: values[0] ?? 0, firstDelta: 0, deltas: new Uint8Array(0), length: values.length };
  const firstDelta = values[1] - values[0];
  const raw = [];
  let prevDelta = firstDelta;
  for (let i = 2; i < values.length; i++) {
    const d = values[i] - values[i - 1];
    raw.push(zigzagEncode(d - prevDelta));
    prevDelta = d;
  }
  return { encoding: 'delta2', first: values[0], firstDelta, deltas: encodeVarints(raw), length: values.length };
}
export function decodeDeltaOfDelta(enc) {
  if (enc.length === 0) return [];
  if (enc.length === 1) return [enc.first];
  const out = new Array(enc.length);
  out[0] = enc.first;
  out[1] = enc.first + enc.firstDelta;
  const raw = decodeVarints(enc.deltas, enc.length - 2);
  let prevDelta = enc.firstDelta;
  for (let i = 2; i < enc.length; i++) {
    const d = prevDelta + zigzagDecode(raw[i - 2]);
    out[i] = out[i - 1] + d;
    prevDelta = d;
  }
  return out;
}
export function encodeBitpack(values) {
  if (values.length === 0) return { encoding: 'bitpack', min: 0, width: 0, packed: new Uint8Array(0), length: 0 };
  let min = values[0];
  let max = values[0];
  for (const v of values) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  const width = bitsNeeded(max - min);
  const shifted = values.map((v) => v - min);
  return { encoding: 'bitpack', min, max, width, packed: bitpack(shifted, width), length: values.length };
}
export function decodeBitpack(enc) {
  const raw = bitunpack(enc.packed, enc.width, enc.length);
  const out = new Array(enc.length);
  for (let i = 0; i < enc.length; i++) out[i] = raw[i] + enc.min;
  return out;
}
export function encodeFor(values) {
  const enc = encodeBitpack(values);
  enc.encoding = 'for';
  return enc;
}
export function encodeBool(values) {
  const bits = values.map((v) => (v ? 1 : 0));
  return { encoding: 'bool-bitpack', packed: bitpack(bits, 1), length: values.length };
}
export function decodeBool(enc) {
  const raw = bitunpack(enc.packed, 1, enc.length);
  return Array.from(raw, (v) => v === 1);
}
export function encodedByteSize(enc) {
  if (!enc) return 0;
  switch (enc.encoding) {
    case 'plain':
      return enc.values.reduce((s, v) => s + estimateValueBytes(v), 0);
    case 'dictionary':
      return enc.dictionary.reduce((s, v) => s + estimateValueBytes(v), 0) + enc.packed.length + 8;
    case 'rle':
      return enc.runs.reduce((s, r) => s + estimateValueBytes(r.value) + 4, 0);
    case 'delta':
    case 'delta2':
      return enc.deltas.length + 16;
    case 'bitpack':
    case 'for':
      return enc.packed.length + 16;
    case 'bool-bitpack':
      return enc.packed.length + 4;
    default:
      return 0;
  }
}
export function decodeEncoded(enc) {
  switch (enc.encoding) {
    case 'plain': return decodePlain(enc);
    case 'dictionary': return decodeDictionary(enc);
    case 'rle': return decodeRle(enc);
    case 'delta': return decodeDelta(enc);
    case 'delta2': return decodeDeltaOfDelta(enc);
    case 'bitpack':
    case 'for': return decodeBitpack(enc);
    case 'bool-bitpack': return decodeBool(enc);
    default: throw new Error(`unknown encoding ${enc.encoding}`);
  }
}
export function getEncoded(enc, index, decodedCache = null) {
  if (index < 0 || index >= enc.length) throw new RangeError(`index ${index} out of range`);
  if (enc.encoding === 'plain') return enc.values[index];
  if (enc.encoding === 'dictionary') {
    const codes = enc.codes ?? bitunpack(enc.packed, enc.width, enc.length);
    return enc.dictionary[codes[index]];
  }
  if (enc.encoding === 'rle') {
    let pos = 0;
    for (const run of enc.runs) {
      if (index < pos + run.count) return run.value;
      pos += run.count;
    }
  }
  if (decodedCache) return decodedCache[index];
  return decodeEncoded(enc)[index];
}
export function candidateEncodings(values, type) {
  const out = [];
  out.push(encodePlain(values));
  if (values.length > 0) out.push(encodeRle(values));
  const distinct = new Set(values).size;
  if (values.length > 0 && distinct < values.length) out.push(encodeDictionary(values));
  if (type === 'bool' && values.length > 0) out.push(encodeBool(values));
  if (type === 'int' && values.length > 0 && values.every((v) => Number.isInteger(v))) {
    out.push(encodeBitpack(values));
    out.push(encodeDelta(values));
    if (values.length > 2) out.push(encodeDeltaOfDelta(values));
  }
  if (type === 'string' && distinct <= Math.max(16, values.length / 2)) {
    if (!out.some((e) => e.encoding === 'dictionary')) out.push(encodeDictionary(values));
  }
  return out;
}
export function chooseEncoding(values, type, forced = null) {
  if (forced) {
    const map = {
      plain: () => encodePlain(values),
      dictionary: () => encodeDictionary(values),
      rle: () => encodeRle(values),
      delta: () => encodeDelta(values),
      delta2: () => encodeDeltaOfDelta(values),
      bitpack: () => encodeBitpack(values),
      for: () => encodeFor(values),
      'bool-bitpack': () => encodeBool(values),
    };
    if (!map[forced]) throw new Error(`unknown forced encoding ${forced}`);
    return map[forced]();
  }
  const candidates = candidateEncodings(values, type);
  let best = candidates[0];
  let bestSize = encodedByteSize(best);
  for (const c of candidates.slice(1)) {
    const size = encodedByteSize(c);
    if (size < bestSize) {
      best = c;
      bestSize = size;
    }
  }
  return best;
}
export function serializeEncoded(enc) {
  const base = { encoding: enc.encoding, length: enc.length };
  if (enc.encoding === 'plain') return { ...base, values: enc.values };
  if (enc.encoding === 'dictionary') return { ...base, dictionary: enc.dictionary, width: enc.width, packed: Array.from(enc.packed) };
  if (enc.encoding === 'rle') return { ...base, runs: enc.runs };
  if (enc.encoding === 'delta') return { ...base, first: enc.first, deltas: Array.from(enc.deltas) };
  if (enc.encoding === 'delta2') return { ...base, first: enc.first, firstDelta: enc.firstDelta, deltas: Array.from(enc.deltas) };
  if (enc.encoding === 'bitpack' || enc.encoding === 'for') return { ...base, min: enc.min, max: enc.max, width: enc.width, packed: Array.from(enc.packed) };
  if (enc.encoding === 'bool-bitpack') return { ...base, packed: Array.from(enc.packed) };
  throw new Error(`cannot serialize ${enc.encoding}`);
}
export function deserializeEncoded(obj) {
  const enc = { ...obj };
  if (obj.packed) enc.packed = Uint8Array.from(obj.packed);
  if (obj.deltas) enc.deltas = Uint8Array.from(obj.deltas);
  if (enc.encoding === 'dictionary') enc.codes = bitunpack(enc.packed, enc.width, enc.length);
  return enc;
}
export function sortedCopy(values) {
  return values.slice().sort(compareValues);
}
