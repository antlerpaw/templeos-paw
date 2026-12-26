import {
  ByteReader,
  ByteWriter,
  commonPrefixLength,
  compareKeys,
  decodeVarint,
  varintLength,
} from "./encoding.mjs";
import { crc32, maskCrc, verifyMaskedCrc } from "./crc32.mjs";
export const BLOCK_TRAILER_SIZE = 5;
export const COMPRESSION_NONE = 0;
export class BlockBuilder {
  #restartInterval;
  #buffer = [];
  #length = 0;
  #restarts = [0];
  #counter = 0;
  #lastKey = "";
  #finished = false;
  constructor(restartInterval = 16) {
    if (!Number.isInteger(restartInterval) || restartInterval <= 0) {
      throw new RangeError("restartInterval must be a positive integer");
    }
    this.#restartInterval = restartInterval;
  }
  get estimatedSize() {
    return this.#length + this.#restarts.length * 4 + 4;
  }
  get entryCount() {
    return this.#counter;
  }
  get isEmpty() {
    return this.#counter === 0;
  }
  add(key, value) {
    if (this.#finished) throw new Error("cannot add to a finished block");
    const keyBuffer = Buffer.from(key, "utf8");
    const valueBuffer = Buffer.isBuffer(value) ? value : Buffer.from(value, "utf8");
    let shared = 0;
    if (this.#counter % this.#restartInterval !== 0) {
      shared = commonPrefixLength(this.#lastKey, key);
    } else if (this.#counter > 0) {
      this.#restarts.push(this.#length);
    }
    const sharedBytes = Buffer.byteLength(key.slice(0, shared), "utf8");
    const nonShared = keyBuffer.subarray(sharedBytes);
    const header = new ByteWriter();
    header.varint(sharedBytes);
    header.varint(nonShared.length);
    header.varint(valueBuffer.length);
    const headerBuffer = header.finish();
    this.#buffer.push(headerBuffer, Buffer.from(nonShared), valueBuffer);
    this.#length += headerBuffer.length + nonShared.length + valueBuffer.length;
    this.#lastKey = key;
    this.#counter++;
    return this;
  }
  finish() {
    this.#finished = true;
    const trailer = Buffer.alloc(this.#restarts.length * 4 + 4);
    this.#restarts.forEach((offset, index) => {
      trailer.writeUInt32LE(offset, index * 4);
    });
    trailer.writeUInt32LE(this.#restarts.length, this.#restarts.length * 4);
    return Buffer.concat([...this.#buffer, trailer]);
  }
  reset() {
    this.#buffer = [];
    this.#length = 0;
    this.#restarts = [0];
    this.#counter = 0;
    this.#lastKey = "";
    this.#finished = false;
  }
}
export function appendBlockTrailer(block, compression = COMPRESSION_NONE) {
  const trailer = Buffer.alloc(BLOCK_TRAILER_SIZE);
  trailer[0] = compression;
  const checksum = maskCrc(crc32(Buffer.concat([block, trailer.subarray(0, 1)])));
  trailer.writeUInt32LE(checksum, 1);
  return Buffer.concat([block, trailer]);
}
export function verifyBlockTrailer(blockWithTrailer) {
  if (blockWithTrailer.length < BLOCK_TRAILER_SIZE) return false;
  const split = blockWithTrailer.length - BLOCK_TRAILER_SIZE;
  const block = blockWithTrailer.subarray(0, split);
  const compression = blockWithTrailer[split];
  const expected = blockWithTrailer.readUInt32LE(split + 1);
  const actualInput = Buffer.concat([block, Buffer.from([compression])]);
  return verifyMaskedCrc(actualInput, expected);
}
export class Block {
  #data;
  #restarts;
  #restartOffset;
  constructor(data) {
    if (data.length < 4) throw new RangeError("block too small");
    const restartCount = data.readUInt32LE(data.length - 4);
    if (restartCount === 0) throw new RangeError("block has no restart points");
    this.#restartOffset = data.length - 4 - restartCount * 4;
    if (this.#restartOffset < 0) throw new RangeError("block restart array overflows");
    this.#data = data;
    this.#restarts = [];
    for (let i = 0; i < restartCount; i++) {
      this.#restarts.push(data.readUInt32LE(this.#restartOffset + i * 4));
    }
    if (this.#restarts[0] !== 0) throw new RangeError("first restart must be 0");
    for (let i = 1; i < this.#restarts.length; i++) {
      if (this.#restarts[i] <= this.#restarts[i - 1]) {
        throw new RangeError("restart offsets must increase");
      }
      if (this.#restarts[i] >= this.#restartOffset) {
        throw new RangeError("restart offset outside entry region");
      }
    }
  }
  get byteLength() {
    return this.#data.length;
  }
  get restartCount() {
    return this.#restarts.length;
  }
  get restarts() {
    return [...this.#restarts];
  }
  #decodeAt(offset, previousKey) {
    let cursor = offset;
    const shared = decodeVarint(this.#data, cursor);
    cursor = shared.nextOffset;
    const nonShared = decodeVarint(this.#data, cursor);
    cursor = nonShared.nextOffset;
    const valueLength = decodeVarint(this.#data, cursor);
    cursor = valueLength.nextOffset;
    const previousBytes = Buffer.from(previousKey, "utf8");
    if (shared.value > previousBytes.length) {
      throw new RangeError("shared prefix longer than previous key");
    }
    const keyEnd = cursor + nonShared.value;
    const valueEnd = keyEnd + valueLength.value;
    if (valueEnd > this.#restartOffset) {
      throw new RangeError("block entry overflows entry region");
    }
    const keyBytes = Buffer.concat([
      previousBytes.subarray(0, shared.value),
      this.#data.subarray(cursor, keyEnd),
    ]);
    return {
      key: keyBytes.toString("utf8"),
      value: Buffer.from(this.#data.subarray(keyEnd, valueEnd)),
      nextOffset: valueEnd,
    };
  }
  #keyAtRestart(index) {
    return this.#decodeAt(this.#restarts[index], "").key;
  }
  iterator() {
    return new BlockIterator(this);
  }
  *entries() {
    const iterator = this.iterator();
    iterator.seekToFirst();
    while (iterator.valid()) {
      yield { key: iterator.key(), value: iterator.value() };
      iterator.next();
    }
  }
  seek(target) {
    const iterator = this.iterator();
    iterator.seek(target);
    return iterator;
  }
  decodeEntryAt(offset, previousKey) {
    return this.#decodeAt(offset, previousKey);
  }
  keyAtRestart(index) {
    return this.#keyAtRestart(index);
  }
  get entryRegionEnd() {
    return this.#restartOffset;
  }
  restartOffsetAt(index) {
    return this.#restarts[index];
  }
}
export class BlockIterator {
  #block;
  #offset = -1;
  #key = "";
  #value = Buffer.alloc(0);
  #valid = false;
  constructor(block) {
    this.#block = block;
  }
  valid() {
    return this.#valid;
  }
  key() {
    if (!this.#valid) throw new Error("iterator is not valid");
    return this.#key;
  }
  value() {
    if (!this.#valid) throw new Error("iterator is not valid");
    return this.#value;
  }
  seekToFirst() {
    if (this.#block.entryRegionEnd === 0) {
      this.#valid = false;
      return false;
    }
    return this.#readAt(0, "");
  }
  #readAt(offset, previousKey) {
    if (offset >= this.#block.entryRegionEnd) {
      this.#valid = false;
      return false;
    }
    const decoded = this.#block.decodeEntryAt(offset, previousKey);
    this.#offset = decoded.nextOffset;
    this.#key = decoded.key;
    this.#value = decoded.value;
    this.#valid = true;
    return true;
  }
  next() {
    if (!this.#valid) return false;
    return this.#readAt(this.#offset, this.#key);
  }
  seek(target) {
    let left = 0;
    let right = this.#block.restartCount - 1;
    while (left < right) {
      const middle = Math.ceil((left + right) / 2);
      const restartKey = this.#block.keyAtRestart(middle);
      if (compareKeys(restartKey, target) <= 0) {
        left = middle;
      } else {
        right = middle - 1;
      }
    }
    let offset = this.#block.restartOffsetAt(left);
    let previousKey = "";
    while (offset < this.#block.entryRegionEnd) {
      const decoded = this.#block.decodeEntryAt(offset, previousKey);
      if (compareKeys(decoded.key, target) >= 0) {
        this.#offset = decoded.nextOffset;
        this.#key = decoded.key;
        this.#value = decoded.value;
        this.#valid = true;
        return true;
      }
      previousKey = decoded.key;
      offset = decoded.nextOffset;
    }
    this.#valid = false;
    return false;
  }
  seekToLast() {
    this.seekToFirst();
    let last = null;
    while (this.#valid) {
      last = { key: this.#key, value: this.#value, offset: this.#offset };
      this.next();
    }
    if (last === null) return false;
    this.#key = last.key;
    this.#value = last.value;
    this.#offset = last.offset;
    this.#valid = true;
    return true;
  }
}
export function encodeBlockHandle(handle) {
  const writer = new ByteWriter();
  writer.varint(handle.offset);
  writer.varint(handle.length);
  return writer.finish();
}
export function decodeBlockHandle(buffer) {
  const reader = new ByteReader(buffer);
  const offset = reader.varint();
  const length = reader.varint();
  return { offset, length };
}
export function blockHandleSize(handle) {
  return varintLength(handle.offset) + varintLength(handle.length);
}
