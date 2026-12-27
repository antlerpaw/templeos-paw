import { HH2Error, SAVESTATE_MAGIC, SAVESTATE_VERSION, crc32 } from "./constants.mjs";
export function rleEncode(bytes) {
  const out = [];
  let index = 0;
  while (index < bytes.length) {
    const value = bytes[index];
    let run = 1;
    while (index + run < bytes.length && bytes[index + run] === value && run < 255) {
      run += 1;
    }
    if (run >= 4) {
      out.push(0x00, run, value);
      index += run;
      continue;
    }
    const literalStart = index;
    let literalLength = 0;
    while (index < bytes.length && literalLength < 127) {
      let ahead = 1;
      while (index + ahead < bytes.length && bytes[index + ahead] === bytes[index] && ahead < 4) {
        ahead += 1;
      }
      if (ahead >= 4 && literalLength > 0) break;
      index += 1;
      literalLength += 1;
    }
    out.push(literalLength);
    for (let i = 0; i < literalLength; i += 1) out.push(bytes[literalStart + i]);
  }
  return new Uint8Array(out);
}
export function rleDecode(bytes, expectedLength) {
  const out = new Uint8Array(expectedLength);
  let read = 0;
  let written = 0;
  while (read < bytes.length) {
    const tag = bytes[read];
    read += 1;
    if (tag === 0) {
      if (read + 1 >= bytes.length) throw new HH2Error("truncated RLE run", "BAD_SAVESTATE");
      const count = bytes[read];
      const value = bytes[read + 1];
      read += 2;
      if (written + count > expectedLength) {
        throw new HH2Error("RLE data overflows the target section", "BAD_SAVESTATE");
      }
      out.fill(value, written, written + count);
      written += count;
    } else {
      const count = tag & 0x7f;
      if (read + count > bytes.length) throw new HH2Error("truncated RLE literal", "BAD_SAVESTATE");
      if (written + count > expectedLength) {
        throw new HH2Error("RLE data overflows the target section", "BAD_SAVESTATE");
      }
      out.set(bytes.subarray(read, read + count), written);
      read += count;
      written += count;
    }
  }
  if (written !== expectedLength) {
    throw new HH2Error(`RLE section decoded to ${written} bytes, expected ${expectedLength}`, "BAD_SAVESTATE");
  }
  return out;
}
export class BinaryWriter {
  constructor() {
    this.chunks = [];
    this.length = 0;
  }
  push(bytes) {
    this.chunks.push(bytes);
    this.length += bytes.length;
  }
  u8(value) {
    this.push(new Uint8Array([value & 0xff]));
  }
  u16(value) {
    this.push(new Uint8Array([value & 0xff, (value >> 8) & 0xff]));
  }
  u32(value) {
    const out = new Uint8Array(4);
    new DataView(out.buffer).setUint32(0, value >>> 0, true);
    this.push(out);
  }
  i32(value) {
    const out = new Uint8Array(4);
    new DataView(out.buffer).setInt32(0, value | 0, true);
    this.push(out);
  }
  f64(value) {
    const out = new Uint8Array(8);
    new DataView(out.buffer).setFloat64(0, Number(value) || 0, true);
    this.push(out);
  }
  bool(value) {
    this.u8(value ? 1 : 0);
  }
  text(value) {
    const encoded = new TextEncoder().encode(String(value));
    this.u16(encoded.length);
    this.push(encoded);
  }
  rawBytes(bytes) {
    this.u32(bytes.length);
    this.push(new Uint8Array(bytes));
  }
  compressedBytes(bytes) {
    const encoded = rleEncode(bytes);
    this.u32(bytes.length);
    this.u32(encoded.length);
    this.push(encoded);
  }
  toBytes() {
    const out = new Uint8Array(this.length);
    let offset = 0;
    for (const chunk of this.chunks) {
      out.set(chunk, offset);
      offset += chunk.length;
    }
    return out;
  }
}
export class BinaryReader {
  constructor(bytes) {
    this.bytes = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    this.position = 0;
  }
  remaining() {
    return this.bytes.length - this.position;
  }
  need(count) {
    if (this.position + count > this.bytes.length) {
      throw new HH2Error("unexpected end of savestate", "BAD_SAVESTATE");
    }
  }
  u8() {
    this.need(1);
    const value = this.bytes[this.position];
    this.position += 1;
    return value;
  }
  u16() {
    this.need(2);
    const value = this.bytes[this.position] | (this.bytes[this.position + 1] << 8);
    this.position += 2;
    return value;
  }
  u32() {
    this.need(4);
    const view = new DataView(this.bytes.buffer, this.bytes.byteOffset + this.position, 4);
    const value = view.getUint32(0, true);
    this.position += 4;
    return value;
  }
  i32() {
    this.need(4);
    const view = new DataView(this.bytes.buffer, this.bytes.byteOffset + this.position, 4);
    const value = view.getInt32(0, true);
    this.position += 4;
    return value;
  }
  f64() {
    this.need(8);
    const view = new DataView(this.bytes.buffer, this.bytes.byteOffset + this.position, 8);
    const value = view.getFloat64(0, true);
    this.position += 8;
    return value;
  }
  bool() {
    return this.u8() !== 0;
  }
  text() {
    const length = this.u16();
    this.need(length);
    const slice = this.bytes.subarray(this.position, this.position + length);
    this.position += length;
    return new TextDecoder().decode(slice);
  }
  rawBytes() {
    const length = this.u32();
    this.need(length);
    const out = new Uint8Array(this.bytes.subarray(this.position, this.position + length));
    this.position += length;
    return out;
  }
  compressedBytes() {
    const expectedLength = this.u32();
    const encodedLength = this.u32();
    this.need(encodedLength);
    const encoded = this.bytes.subarray(this.position, this.position + encodedLength);
    this.position += encodedLength;
    return rleDecode(encoded, expectedLength);
  }
}
function writeJsonSection(writer, name, value) {
  const payload = new TextEncoder().encode(JSON.stringify(value, jsonReplacer));
  writer.text(name);
  writer.u32(payload.length);
  writer.push(payload);
}
function jsonReplacer(key, value) {
  if (value instanceof Uint8Array) {
    return { __hh2_bytes: Array.from(value) };
  }
  return value;
}
function jsonReviver(key, value) {
  if (value && typeof value === "object" && Array.isArray(value.__hh2_bytes)) {
    return new Uint8Array(value.__hh2_bytes);
  }
  return value;
}
export function encodeSavestate(state, meta = {}) {
  const writer = new BinaryWriter();
  for (const char of SAVESTATE_MAGIC) writer.u8(char.charCodeAt(0));
  writer.u16(SAVESTATE_VERSION);
  writer.u32(meta.fingerprint ?? state.cartridge?.fingerprint ?? 0);
  writer.text(meta.title ?? "");
  writer.u32(meta.frameCount ?? state.video?.frameCount ?? 0);
  const sections = [
    ["cpu", state.cpu],
    ["bus", state.bus],
    ["video", state.video],
    ["audio", state.audio],
    ["cartridge", state.cartridge],
    ["machine", state.machine],
  ];
  const present = sections.filter(([, value]) => value !== undefined && value !== null);
  writer.u8(present.length);
  for (const [name, value] of present) {
    if (name === "bus" || name === "video") {
      writeBinaryHeavySection(writer, name, value);
    } else {
      writeJsonSection(writer, name, value);
    }
  }
  const body = writer.toBytes();
  const checksum = crc32(body);
  const out = new Uint8Array(body.length + 4);
  out.set(body, 0);
  new DataView(out.buffer).setUint32(body.length, checksum, true);
  return out;
}
function writeBinaryHeavySection(writer, name, value) {
  const shallow = {};
  const byteFields = [];
  for (const [key, fieldValue] of Object.entries(value)) {
    if (fieldValue instanceof Uint8Array) byteFields.push([key, fieldValue]);
    else shallow[key] = fieldValue;
  }
  writer.text(name);
  writer.u32(0xffffffff);
  const payloadWriter = new BinaryWriter();
  const jsonPayload = new TextEncoder().encode(JSON.stringify(shallow, jsonReplacer));
  payloadWriter.u32(jsonPayload.length);
  payloadWriter.push(jsonPayload);
  payloadWriter.u8(byteFields.length);
  for (const [key, bytes] of byteFields) {
    payloadWriter.text(key);
    payloadWriter.compressedBytes(bytes);
  }
  const payload = payloadWriter.toBytes();
  writer.u32(payload.length);
  writer.push(payload);
}
function readBinaryHeavySection(reader) {
  const payloadLength = reader.u32();
  reader.need(payloadLength);
  const payloadReader = new BinaryReader(
    reader.bytes.subarray(reader.position, reader.position + payloadLength),
  );
  reader.position += payloadLength;
  const jsonLength = payloadReader.u32();
  payloadReader.need(jsonLength);
  const jsonText = new TextDecoder().decode(
    payloadReader.bytes.subarray(payloadReader.position, payloadReader.position + jsonLength),
  );
  payloadReader.position += jsonLength;
  const value = JSON.parse(jsonText, jsonReviver);
  const fieldCount = payloadReader.u8();
  for (let i = 0; i < fieldCount; i += 1) {
    const key = payloadReader.text();
    value[key] = payloadReader.compressedBytes();
  }
  return value;
}
export function decodeSavestate(bytes) {
  const source = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (source.length < 16) throw new HH2Error("savestate is too small", "BAD_SAVESTATE");
  const body = source.subarray(0, source.length - 4);
  const storedCrc = new DataView(
    source.buffer,
    source.byteOffset + source.length - 4,
    4,
  ).getUint32(0, true);
  if (crc32(body) !== storedCrc) {
    throw new HH2Error("savestate CRC mismatch (file is corrupted)", "BAD_SAVESTATE_CRC");
  }
  const reader = new BinaryReader(body);
  let magic = "";
  for (let i = 0; i < 4; i += 1) magic += String.fromCharCode(reader.u8());
  if (magic !== SAVESTATE_MAGIC) {
    throw new HH2Error(`bad savestate magic "${magic}"`, "BAD_SAVESTATE");
  }
  const version = reader.u16();
  if (version > SAVESTATE_VERSION) {
    throw new HH2Error(`savestate version ${version} is newer than supported ${SAVESTATE_VERSION}`, "BAD_SAVESTATE_VERSION");
  }
  const fingerprint = reader.u32();
  const title = reader.text();
  const frameCount = reader.u32();
  const sectionCount = reader.u8();
  const state = { meta: { version, fingerprint, title, frameCount } };
  for (let i = 0; i < sectionCount; i += 1) {
    const name = reader.text();
    const marker = reader.u32();
    if (marker === 0xffffffff) {
      state[name] = readBinaryHeavySection(reader);
    } else {
      reader.need(marker);
      const payload = reader.bytes.subarray(reader.position, reader.position + marker);
      reader.position += marker;
      state[name] = JSON.parse(new TextDecoder().decode(payload), jsonReviver);
    }
  }
  return state;
}
export function inspectSavestate(bytes) {
  const state = decodeSavestate(bytes);
  return {
    ...state.meta,
    sections: Object.keys(state).filter((key) => key !== "meta"),
    sizeBytes: bytes.length,
    cpuPc: state.cpu?.pc ?? null,
    cpuSp: state.cpu?.sp ?? null,
  };
}
export class SavestateSlots {
  constructor(capacity = 10) {
    this.capacity = capacity;
    this.slots = new Map();
  }
  store(slot, bytes, label = "") {
    if (slot < 0 || slot >= this.capacity) {
      throw new HH2Error(`savestate slot ${slot} out of range`, "BAD_SLOT");
    }
    this.slots.set(slot, {
      bytes: new Uint8Array(bytes),
      label,
      savedAtFrame: inspectSavestate(bytes).frameCount,
    });
    return slot;
  }
  load(slot) {
    const entry = this.slots.get(slot);
    if (!entry) throw new HH2Error(`savestate slot ${slot} is empty`, "EMPTY_SLOT");
    return new Uint8Array(entry.bytes);
  }
  has(slot) {
    return this.slots.has(slot);
  }
  clear(slot) {
    return this.slots.delete(slot);
  }
  list() {
    return [...this.slots.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([slot, entry]) => ({
        slot,
        label: entry.label,
        sizeBytes: entry.bytes.length,
        savedAtFrame: entry.savedAtFrame,
      }));
  }
}
