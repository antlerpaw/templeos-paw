import { outOfBoundsTrap, trap } from "./errors.mjs";
import { normalizeLimits } from "./types.mjs";

export const PAGE_SIZE = 65536;
export const MAX_PAGES_32 = 65536;

export class Memory {
  constructor(descriptor = {}) {
    const initial = descriptor.initial ?? descriptor.min ?? 0;
    const maximum = descriptor.maximum ?? descriptor.max ?? null;
    this.limits = normalizeLimits(
      { min: initial, max: maximum, shared: descriptor.shared, is64: descriptor.is64 },
      descriptor.is64,
    );
    this.is64 = this.limits.is64;
    this.shared = this.limits.shared;
    const pages = Number(this.limits.min);
    if (!Number.isSafeInteger(pages) || pages < 0) {
      trap("memory size out of range");
    }
    if (!this.is64 && pages > MAX_PAGES_32) {
      trap("memory size out of range");
    }
    this.buffer = new ArrayBuffer(pages * PAGE_SIZE);
    this.view = new DataView(this.buffer);
    this.bytes = new Uint8Array(this.buffer);
  }
  get pageCount() {
    return this.buffer.byteLength / PAGE_SIZE;
  }
  get byteLength() {
    return this.buffer.byteLength;
  }
  refresh() {
    if (this.view.buffer !== this.buffer) {
      this.view = new DataView(this.buffer);
      this.bytes = new Uint8Array(this.buffer);
    }
  }
  grow(delta) {
    const amount = typeof delta === "bigint" ? delta : BigInt(delta >>> 0);
    const oldPages = BigInt(this.pageCount);
    const newPages = oldPages + amount;
    const hardMax = this.is64 ? 2n ** 48n : BigInt(MAX_PAGES_32);
    if (amount < 0n || newPages > hardMax) {
      return this.is64 ? -1n : -1;
    }
    if (this.limits.max !== null && newPages > this.limits.max) {
      return this.is64 ? -1n : -1;
    }
    const newByteLength = Number(newPages) * PAGE_SIZE;
    if (!Number.isSafeInteger(newByteLength)) {
      return this.is64 ? -1n : -1;
    }
    let next;
    try {
      next = new ArrayBuffer(newByteLength);
    } catch {
      return this.is64 ? -1n : -1;
    }
    new Uint8Array(next).set(this.bytes);
    this.buffer = next;
    this.view = new DataView(next);
    this.bytes = new Uint8Array(next);
    return this.is64 ? oldPages : Number(oldPages);
  }
  checkRange(address, length) {
    if (!Number.isSafeInteger(address) || address < 0) {
      outOfBoundsTrap("memory");
    }
    if (address + length > this.buffer.byteLength) {
      outOfBoundsTrap("memory");
    }
  }
  load(address, name) {
    this.refresh();
    switch (name) {
      case "i32.load":
        this.checkRange(address, 4);
        return this.view.getInt32(address, true);
      case "i64.load":
        this.checkRange(address, 8);
        return this.view.getBigInt64(address, true);
      case "f32.load":
        this.checkRange(address, 4);
        return this.view.getFloat32(address, true);
      case "f64.load":
        this.checkRange(address, 8);
        return this.view.getFloat64(address, true);
      case "i32.load8_s":
        this.checkRange(address, 1);
        return this.view.getInt8(address);
      case "i32.load8_u":
        this.checkRange(address, 1);
        return this.view.getUint8(address);
      case "i32.load16_s":
        this.checkRange(address, 2);
        return this.view.getInt16(address, true);
      case "i32.load16_u":
        this.checkRange(address, 2);
        return this.view.getUint16(address, true);
      case "i64.load8_s":
        this.checkRange(address, 1);
        return BigInt(this.view.getInt8(address));
      case "i64.load8_u":
        this.checkRange(address, 1);
        return BigInt(this.view.getUint8(address));
      case "i64.load16_s":
        this.checkRange(address, 2);
        return BigInt(this.view.getInt16(address, true));
      case "i64.load16_u":
        this.checkRange(address, 2);
        return BigInt(this.view.getUint16(address, true));
      case "i64.load32_s":
        this.checkRange(address, 4);
        return BigInt(this.view.getInt32(address, true));
      case "i64.load32_u":
        this.checkRange(address, 4);
        return BigInt(this.view.getUint32(address, true));
      default:
        trap(`unknown load ${name}`);
    }
  }
  store(address, name, value) {
    this.refresh();
    switch (name) {
      case "i32.store":
        this.checkRange(address, 4);
        this.view.setInt32(address, value | 0, true);
        return;
      case "i64.store":
        this.checkRange(address, 8);
        this.view.setBigInt64(address, BigInt.asIntN(64, value), true);
        return;
      case "f32.store":
        this.checkRange(address, 4);
        this.view.setFloat32(address, value, true);
        return;
      case "f64.store":
        this.checkRange(address, 8);
        this.view.setFloat64(address, value, true);
        return;
      case "i32.store8":
        this.checkRange(address, 1);
        this.view.setUint8(address, value & 0xff);
        return;
      case "i32.store16":
        this.checkRange(address, 2);
        this.view.setUint16(address, value & 0xffff, true);
        return;
      case "i64.store8":
        this.checkRange(address, 1);
        this.view.setUint8(address, Number(value & 0xffn));
        return;
      case "i64.store16":
        this.checkRange(address, 2);
        this.view.setUint16(address, Number(value & 0xffffn), true);
        return;
      case "i64.store32":
        this.checkRange(address, 4);
        this.view.setUint32(address, Number(value & 0xffffffffn), true);
        return;
      default:
        trap(`unknown store ${name}`);
    }
  }
  fill(address, byteValue, length) {
    this.checkRange(address, length);
    this.refresh();
    this.bytes.fill(byteValue & 0xff, address, address + length);
  }
  copyFrom(source, sourceAddress, destAddress, length) {
    source.checkRange(sourceAddress, length);
    this.checkRange(destAddress, length);
    source.refresh();
    this.refresh();
    const chunk = source.bytes.slice(sourceAddress, sourceAddress + length);
    this.bytes.set(chunk, destAddress);
  }
  initFrom(data, dataOffset, destAddress, length) {
    if (dataOffset + length > data.length) {
      outOfBoundsTrap("data segment");
    }
    this.checkRange(destAddress, length);
    this.refresh();
    this.bytes.set(data.subarray(dataOffset, dataOffset + length), destAddress);
  }
  readBytes(address, length) {
    this.checkRange(address, length);
    this.refresh();
    return this.bytes.slice(address, address + length);
  }
  writeBytes(address, data) {
    this.checkRange(address, data.length);
    this.refresh();
    this.bytes.set(data, address);
  }
}

export class Table {
  constructor(descriptor = {}) {
    const initial = descriptor.initial ?? descriptor.min ?? 0;
    const maximum = descriptor.maximum ?? descriptor.max ?? null;
    this.elementType = descriptor.element ?? descriptor.elementType ?? "funcref";
    this.limits = normalizeLimits({ min: initial, max: maximum });
    this.elements = new Array(Number(this.limits.min)).fill(null);
  }
  get length() {
    return this.elements.length;
  }
  get(index) {
    if (!Number.isSafeInteger(index) || index < 0 || index >= this.elements.length) {
      outOfBoundsTrap("table");
    }
    return this.elements[index];
  }
  set(index, value) {
    if (!Number.isSafeInteger(index) || index < 0 || index >= this.elements.length) {
      outOfBoundsTrap("table");
    }
    this.elements[index] = value ?? null;
  }
  grow(delta, initValue = null) {
    const amount = delta >>> 0;
    const oldLength = this.elements.length;
    const newLength = oldLength + amount;
    if (this.limits.max !== null && BigInt(newLength) > this.limits.max) {
      return -1;
    }
    if (newLength > 0xffffffff) {
      return -1;
    }
    for (let i = 0; i < amount; i += 1) {
      this.elements.push(initValue ?? null);
    }
    return oldLength;
  }
  fill(index, value, length) {
    if (index + length > this.elements.length) {
      outOfBoundsTrap("table");
    }
    for (let i = 0; i < length; i += 1) {
      this.elements[index + i] = value ?? null;
    }
  }
  copyFrom(source, sourceIndex, destIndex, length) {
    if (sourceIndex + length > source.elements.length) {
      outOfBoundsTrap("table");
    }
    if (destIndex + length > this.elements.length) {
      outOfBoundsTrap("table");
    }
    const chunk = source.elements.slice(sourceIndex, sourceIndex + length);
    for (let i = 0; i < length; i += 1) {
      this.elements[destIndex + i] = chunk[i];
    }
  }
  initFrom(values, valuesOffset, destIndex, length) {
    if (valuesOffset + length > values.length) {
      outOfBoundsTrap("element segment");
    }
    if (destIndex + length > this.elements.length) {
      outOfBoundsTrap("table");
    }
    for (let i = 0; i < length; i += 1) {
      this.elements[destIndex + i] = values[valuesOffset + i] ?? null;
    }
  }
}

export class Global {
  constructor(descriptor = {}, value = undefined) {
    this.valueType = descriptor.value ?? descriptor.valueType ?? "i32";
    this.mutable = Boolean(descriptor.mutable);
    this._value = value;
    if (this._value === undefined) {
      if (this.valueType === "i64") {
        this._value = 0n;
      } else if (this.valueType === "funcref" || this.valueType === "externref") {
        this._value = null;
      } else {
        this._value = 0;
      }
    }
  }
  get value() {
    return this._value;
  }
  set value(next) {
    if (!this.mutable) {
      trap("global is immutable");
    }
    this._value = next;
  }
  setInternal(next) {
    this._value = next;
  }
}
