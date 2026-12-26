import {
  BitReader,
  BitWriter,
  ByteReader,
  ByteWriter,
  bitsToFloat,
  countLeadingZeros64,
  countTrailingZeros64,
  floatToBits,
} from './bitstream.mjs';
export function encodeGorillaFloats(values) {
  const writer = new BitWriter();
  if (values.length === 0) {
    return { buffer: Buffer.alloc(0), bitLength: 0, count: 0 };
  }
  let previousBits = floatToBits(values[0]);
  writer.writeBits(previousBits, 64);
  let previousLeading = 64;
  let previousTrailing = 0;
  for (let i = 1; i < values.length; i += 1) {
    const bits = floatToBits(values[i]);
    const xor = bits ^ previousBits;
    previousBits = bits;
    if (xor === 0n) {
      writer.writeBit(0);
      continue;
    }
    writer.writeBit(1);
    let leading = countLeadingZeros64(xor);
    const trailing = countTrailingZeros64(xor);
    if (leading >= previousLeading && trailing >= previousTrailing) {
      writer.writeBit(0);
      const meaningful = 64 - previousLeading - previousTrailing;
      writer.writeBits(xor >> BigInt(previousTrailing), meaningful);
      continue;
    }
    writer.writeBit(1);
    if (leading > 31) {
      leading = 31;
    }
    const meaningful = 64 - leading - trailing;
    writer.writeBits(BigInt(leading), 5);
    writer.writeBits(BigInt(meaningful - 1), 6);
    writer.writeBits(xor >> BigInt(trailing), meaningful);
    previousLeading = leading;
    previousTrailing = trailing;
  }
  return {
    buffer: writer.toBuffer(),
    bitLength: writer.bitLength,
    count: values.length,
  };
}
export function decodeGorillaFloats(buffer, count, bitLength = null) {
  if (count === 0) {
    return [];
  }
  const reader = new BitReader(buffer, bitLength);
  let previousBits = reader.readBits(64);
  const values = [bitsToFloat(previousBits)];
  let previousLeading = 64;
  let previousTrailing = 0;
  for (let i = 1; i < count; i += 1) {
    const marker = reader.readBit();
    if (marker === 0) {
      values.push(bitsToFloat(previousBits));
      continue;
    }
    const control = reader.readBit();
    let xor;
    if (control === 0) {
      const meaningful = 64 - previousLeading - previousTrailing;
      const stored = reader.readBits(meaningful);
      xor = stored << BigInt(previousTrailing);
    } else {
      const leading = Number(reader.readBits(5));
      const meaningful = Number(reader.readBits(6)) + 1;
      const trailing = 64 - leading - meaningful;
      if (trailing < 0) {
        throw new RangeError('corrupt gorilla float block');
      }
      const stored = reader.readBits(meaningful);
      xor = stored << BigInt(trailing);
      previousLeading = leading;
      previousTrailing = trailing;
    }
    previousBits ^= xor;
    values.push(bitsToFloat(previousBits));
  }
  return values;
}
export function encodeDeltaOfDelta(timestamps) {
  const writer = new BitWriter();
  if (timestamps.length === 0) {
    return {
      buffer: Buffer.alloc(0),
      bitLength: 0,
      count: 0,
      first: 0,
      firstDelta: 0,
    };
  }
  const first = timestamps[0];
  const firstDelta = timestamps.length > 1 ? timestamps[1] - timestamps[0] : 0;
  let previousDelta = firstDelta;
  for (let i = 2; i < timestamps.length; i += 1) {
    const delta = timestamps[i] - timestamps[i - 1];
    const dod = delta - previousDelta;
    previousDelta = delta;
    if (dod === 0) {
      writer.writeBit(0);
    } else if (dod >= -63 && dod <= 64) {
      writer.writeBits(0b10n, 2);
      writer.writeSigned(BigInt(dod), 7);
    } else if (dod >= -255 && dod <= 256) {
      writer.writeBits(0b110n, 3);
      writer.writeSigned(BigInt(dod), 9);
    } else if (dod >= -2047 && dod <= 2048) {
      writer.writeBits(0b1110n, 4);
      writer.writeSigned(BigInt(dod), 12);
    } else {
      writer.writeBits(0b1111n, 4);
      writer.writeSigned(BigInt(dod), 32);
    }
  }
  return {
    buffer: writer.toBuffer(),
    bitLength: writer.bitLength,
    count: timestamps.length,
    first,
    firstDelta,
  };
}
export function decodeDeltaOfDelta(encoded) {
  const { buffer, bitLength, count, first, firstDelta } = encoded;
  if (count === 0) {
    return [];
  }
  if (count === 1) {
    return [first];
  }
  const reader = new BitReader(buffer, bitLength);
  const timestamps = [first, first + firstDelta];
  let previousDelta = firstDelta;
  for (let i = 2; i < count; i += 1) {
    let dod;
    if (reader.readBit() === 0) {
      dod = 0;
    } else if (reader.readBit() === 0) {
      dod = Number(reader.readSigned(7));
    } else if (reader.readBit() === 0) {
      dod = Number(reader.readSigned(9));
    } else if (reader.readBit() === 0) {
      dod = Number(reader.readSigned(12));
    } else {
      dod = Number(reader.readSigned(32));
    }
    const delta = previousDelta + dod;
    previousDelta = delta;
    timestamps.push(timestamps[i - 1] + delta);
  }
  return timestamps;
}
export function encodeRLE(values) {
  const writer = new ByteWriter();
  const runs = [];
  for (const value of values) {
    const last = runs[runs.length - 1];
    if (last && Object.is(last.value, value)) {
      last.count += 1;
    } else {
      runs.push({ value, count: 1 });
    }
  }
  writer.uvarint(runs.length);
  for (const run of runs) {
    writer.uvarint(run.count);
    writer.f64(run.value);
  }
  return { buffer: writer.toBuffer(), runs: runs.length, count: values.length };
}
export function decodeRLE(buffer, expectedCount = null) {
  const reader = new ByteReader(buffer);
  const runCount = Number(reader.uvarint());
  const values = [];
  for (let i = 0; i < runCount; i += 1) {
    const count = Number(reader.uvarint());
    const value = reader.f64();
    for (let j = 0; j < count; j += 1) {
      values.push(value);
    }
  }
  if (expectedCount !== null && values.length !== expectedCount) {
    throw new RangeError('RLE count mismatch');
  }
  return values;
}
export function encodeIntRLE(values) {
  const writer = new ByteWriter();
  let runs = 0;
  let i = 0;
  const encodedRuns = [];
  while (i < values.length) {
    let j = i + 1;
    while (j < values.length && values[j] === values[i]) {
      j += 1;
    }
    encodedRuns.push({ value: values[i], count: j - i });
    runs += 1;
    i = j;
  }
  writer.uvarint(runs);
  for (const run of encodedRuns) {
    writer.uvarint(run.count);
    writer.svarint(run.value);
  }
  return writer.toBuffer();
}
export function decodeIntRLE(buffer) {
  const reader = new ByteReader(buffer);
  const runs = Number(reader.uvarint());
  const values = [];
  for (let i = 0; i < runs; i += 1) {
    const count = Number(reader.uvarint());
    const value = Number(reader.svarint());
    for (let j = 0; j < count; j += 1) {
      values.push(value);
    }
  }
  return values;
}
export function encodeDeltaInts(values) {
  if (values.length === 0) {
    return Buffer.alloc(0);
  }
  const writer = new ByteWriter();
  writer.svarint(values[0]);
  let previous = values[0];
  for (let i = 1; i < values.length; i += 1) {
    writer.svarint(values[i] - previous);
    previous = values[i];
  }
  return writer.toBuffer();
}
export function decodeDeltaInts(buffer, count) {
  if (count === 0) {
    return [];
  }
  const reader = new ByteReader(buffer);
  const values = [Number(reader.svarint())];
  for (let i = 1; i < count; i += 1) {
    values.push(values[i - 1] + Number(reader.svarint()));
  }
  return values;
}
export function chooseFloatEncoding(values) {
  const gorilla = encodeGorillaFloats(values);
  const rle = encodeRLE(values);
  if (rle.buffer.length < gorilla.buffer.length) {
    return {
      mode: 'rle',
      buffer: rle.buffer,
      bitLength: rle.buffer.length * 8,
      count: values.length,
    };
  }
  return {
    mode: 'gorilla',
    buffer: gorilla.buffer,
    bitLength: gorilla.bitLength,
    count: values.length,
  };
}
export function decodeFloatEncoding(encoded) {
  if (encoded.mode === 'rle') {
    return decodeRLE(encoded.buffer, encoded.count);
  }
  if (encoded.mode === 'gorilla') {
    return decodeGorillaFloats(encoded.buffer, encoded.count, encoded.bitLength);
  }
  throw new RangeError(`unknown float encoding ${encoded.mode}`);
}
export function compressionStats(values, timestamps) {
  const rawBytes = values.length * 16;
  const floats = chooseFloatEncoding(values);
  const times = encodeDeltaOfDelta(timestamps);
  const compressedBytes = floats.buffer.length + times.buffer.length + 16;
  return {
    points: values.length,
    rawBytes,
    compressedBytes,
    ratio: compressedBytes === 0 ? 0 : rawBytes / compressedBytes,
    bytesPerPoint: values.length === 0 ? 0 : compressedBytes / values.length,
    floatMode: floats.mode,
    floatBytes: floats.buffer.length,
    timestampBytes: times.buffer.length,
  };
}
export function estimateGorillaBytes(values) {
  return encodeGorillaFloats(values).buffer.length;
}
export function isMonotonic(timestamps, strict = false) {
  for (let i = 1; i < timestamps.length; i += 1) {
    if (strict && timestamps[i] <= timestamps[i - 1]) {
      return false;
    }
    if (!strict && timestamps[i] < timestamps[i - 1]) {
      return false;
    }
  }
  return true;
}
