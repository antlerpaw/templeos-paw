import { compileError } from "./errors.mjs";

export class ByteReader {
  constructor(bytes, offset = 0, end = bytes.length) {
    this.bytes = bytes;
    this.pos = offset;
    this.end = end;
  }
  get remaining() {
    return this.end - this.pos;
  }
  get eof() {
    return this.pos >= this.end;
  }
  byte() {
    if (this.pos >= this.end) {
      compileError("unexpected end of module");
    }
    const value = this.bytes[this.pos];
    this.pos += 1;
    return value;
  }
  peek() {
    if (this.pos >= this.end) {
      compileError("unexpected end of module");
    }
    return this.bytes[this.pos];
  }
  bytesSlice(count) {
    if (count < 0 || this.pos + count > this.end) {
      compileError("unexpected end of module");
    }
    const out = this.bytes.subarray(this.pos, this.pos + count);
    this.pos += count;
    return out;
  }
  u32() {
    let result = 0;
    let shift = 0;
    for (let i = 0; i < 5; i += 1) {
      const byte = this.byte();
      const low = byte & 0x7f;
      if (i === 4 && low > 0x0f) {
        compileError("integer representation too long");
      }
      result += low * 2 ** shift;
      if ((byte & 0x80) === 0) {
        return result >>> 0;
      }
      shift += 7;
    }
    compileError("integer representation too long");
  }
  u64() {
    let result = 0n;
    let shift = 0n;
    for (let i = 0; i < 10; i += 1) {
      const byte = this.byte();
      const low = BigInt(byte & 0x7f);
      if (i === 9 && low > 1n) {
        compileError("integer representation too long");
      }
      result |= low << shift;
      if ((byte & 0x80) === 0) {
        return result;
      }
      shift += 7n;
    }
    compileError("integer representation too long");
  }
  s32() {
    let result = 0;
    let shift = 0;
    let byte = 0;
    for (let i = 0; i < 5; i += 1) {
      byte = this.byte();
      result |= (byte & 0x7f) << shift;
      shift += 7;
      if ((byte & 0x80) === 0) {
        if (shift < 32 && (byte & 0x40) !== 0) {
          result |= -1 << shift;
        }
        return result | 0;
      }
    }
    compileError("integer representation too long");
  }
  s33() {
    const value = this.s64();
    if (value < -4294967296n || value > 4294967295n) {
      compileError("block type out of range");
    }
    return Number(value);
  }
  s64() {
    let result = 0n;
    let shift = 0n;
    let byte = 0;
    for (let i = 0; i < 10; i += 1) {
      byte = this.byte();
      result |= BigInt(byte & 0x7f) << shift;
      shift += 7n;
      if ((byte & 0x80) === 0) {
        if (shift < 64n && (byte & 0x40) !== 0) {
          result |= -1n << shift;
        }
        return BigInt.asIntN(64, result);
      }
    }
    compileError("integer representation too long");
  }
  f32() {
    const raw = this.bytesSlice(4);
    const view = new DataView(raw.buffer, raw.byteOffset, 4);
    return view.getFloat32(0, true);
  }
  f64() {
    const raw = this.bytesSlice(8);
    const view = new DataView(raw.buffer, raw.byteOffset, 8);
    return view.getFloat64(0, true);
  }
  name() {
    const length = this.u32();
    const raw = this.bytesSlice(length);
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(raw);
    } catch {
      compileError("invalid UTF-8 name");
    }
  }
  subReader(length) {
    if (length < 0 || this.pos + length > this.end) {
      compileError("section size exceeds module");
    }
    const sub = new ByteReader(this.bytes, this.pos, this.pos + length);
    this.pos += length;
    return sub;
  }
  expectEnd(context) {
    if (!this.eof) {
      compileError(`trailing bytes in ${context}`);
    }
  }
}

export class ByteWriter {
  constructor() {
    this.out = [];
  }
  get length() {
    return this.out.length;
  }
  byte(value) {
    this.out.push(value & 0xff);
    return this;
  }
  bytes(values) {
    for (const value of values) {
      this.out.push(value & 0xff);
    }
    return this;
  }
  u32(value) {
    let remaining = value >>> 0;
    do {
      let byte = remaining & 0x7f;
      remaining >>>= 7;
      if (remaining !== 0) {
        byte |= 0x80;
      }
      this.out.push(byte);
    } while (remaining !== 0);
    return this;
  }
  u64(value) {
    let remaining = BigInt.asUintN(64, BigInt(value));
    do {
      let byte = Number(remaining & 0x7fn);
      remaining >>= 7n;
      if (remaining !== 0n) {
        byte |= 0x80;
      }
      this.out.push(byte);
    } while (remaining !== 0n);
    return this;
  }
  s32(value) {
    return this.s64(BigInt(value | 0), 32);
  }
  s33(value) {
    return this.s64(BigInt(value), 33);
  }
  s64(value, bits = 64) {
    let remaining = BigInt.asIntN(bits, BigInt(value));
    let more = true;
    while (more) {
      let byte = Number(remaining & 0x7fn);
      remaining >>= 7n;
      const signBit = (byte & 0x40) !== 0;
      if ((remaining === 0n && !signBit) || (remaining === -1n && signBit)) {
        more = false;
      } else {
        byte |= 0x80;
      }
      this.out.push(byte);
    }
    return this;
  }
  f32(value) {
    const buffer = new ArrayBuffer(4);
    new DataView(buffer).setFloat32(0, value, true);
    return this.bytes(new Uint8Array(buffer));
  }
  f64(value) {
    const buffer = new ArrayBuffer(8);
    new DataView(buffer).setFloat64(0, value, true);
    return this.bytes(new Uint8Array(buffer));
  }
  name(value) {
    const encoded = new TextEncoder().encode(value);
    this.u32(encoded.length);
    return this.bytes(encoded);
  }
  vec(items, writeItem) {
    this.u32(items.length);
    for (const item of items) {
      writeItem(this, item);
    }
    return this;
  }
  toBytes() {
    return Uint8Array.from(this.out);
  }
}

export function encodeU32(value) {
  return new ByteWriter().u32(value).toBytes();
}
export function encodeS32(value) {
  return new ByteWriter().s32(value).toBytes();
}
export function encodeS64(value) {
  return new ByteWriter().s64(value).toBytes();
}
export function decodeU32(bytes, offset = 0) {
  const reader = new ByteReader(bytes, offset);
  const value = reader.u32();
  return { value, next: reader.pos };
}
export function decodeS32(bytes, offset = 0) {
  const reader = new ByteReader(bytes, offset);
  const value = reader.s32();
  return { value, next: reader.pos };
}
export function decodeS64(bytes, offset = 0) {
  const reader = new ByteReader(bytes, offset);
  const value = reader.s64();
  return { value, next: reader.pos };
}
