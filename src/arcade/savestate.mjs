import { crc32 } from "./rom.mjs";
export const SAVESTATE_MAGIC = Object.freeze([0x50, 0x41, 0x57, 0x53, 0x41, 0x56, 0x45, 0x00]);
export const SAVESTATE_VERSION = 1;
export class SavestateError extends Error {
  constructor(message) {
    super(message);
    this.name = "SavestateError";
  }
}
export function rleCompress(bytes) {
  const out = [];
  let i = 0;
  while (i < bytes.length) {
    const value = bytes[i];
    let run = 1;
    while (i + run < bytes.length && bytes[i + run] === value && run < 130) run += 1;
    if (run >= 3) {
      out.push(0x80 | (run - 3), value);
      i += run;
      continue;
    }
    const literalStart = i;
    let literalLength = 0;
    while (i < bytes.length && literalLength < 128) {
      let ahead = 1;
      while (i + ahead < bytes.length && bytes[i + ahead] === bytes[i] && ahead < 3) ahead += 1;
      if (ahead >= 3 && literalLength > 0) break;
      i += 1;
      literalLength += 1;
    }
    out.push(literalLength - 1);
    for (let j = 0; j < literalLength; j += 1) out.push(bytes[literalStart + j]);
  }
  return Uint8Array.from(out);
}
export function rleDecompress(bytes, expectedLength = null) {
  const out = [];
  let i = 0;
  while (i < bytes.length) {
    const header = bytes[i];
    i += 1;
    if (header & 0x80) {
      const run = (header & 0x7f) + 3;
      if (i >= bytes.length) throw new SavestateError("truncated RLE run");
      const value = bytes[i];
      i += 1;
      for (let j = 0; j < run; j += 1) out.push(value);
    } else {
      const length = header + 1;
      if (i + length > bytes.length) throw new SavestateError("truncated RLE literal");
      for (let j = 0; j < length; j += 1) out.push(bytes[i + j]);
      i += length;
    }
  }
  const result = Uint8Array.from(out);
  if (expectedLength !== null && result.length !== expectedLength) {
    throw new SavestateError(`RLE length mismatch: expected ${expectedLength}, got ${result.length}`);
  }
  return result;
}
export function encodeSection(name, data) {
  const nameBytes = new TextEncoder().encode(name);
  if (nameBytes.length > 255) throw new SavestateError("section name too long");
  const compressed = rleCompress(data);
  const useCompressed = compressed.length < data.length;
  const payload = useCompressed ? compressed : data;
  const out = new Uint8Array(1 + nameBytes.length + 1 + 4 + 4 + 4 + payload.length);
  const view = new DataView(out.buffer);
  let offset = 0;
  out[offset] = nameBytes.length;
  offset += 1;
  out.set(nameBytes, offset);
  offset += nameBytes.length;
  out[offset] = useCompressed ? 1 : 0;
  offset += 1;
  view.setUint32(offset, data.length, true);
  offset += 4;
  view.setUint32(offset, payload.length, true);
  offset += 4;
  view.setUint32(offset, crc32(data), true);
  offset += 4;
  out.set(payload, offset);
  return out;
}
export function decodeSections(bytes, startOffset = 0) {
  const sections = new Map();
  let offset = startOffset;
  while (offset < bytes.length) {
    const nameLength = bytes[offset];
    offset += 1;
    if (offset + nameLength + 13 > bytes.length) throw new SavestateError("truncated section header");
    const name = new TextDecoder().decode(bytes.subarray(offset, offset + nameLength));
    offset += nameLength;
    const flags = bytes[offset];
    offset += 1;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const originalLength = view.getUint32(offset, true);
    offset += 4;
    const payloadLength = view.getUint32(offset, true);
    offset += 4;
    const expectedCrc = view.getUint32(offset, true);
    offset += 4;
    if (offset + payloadLength > bytes.length) throw new SavestateError(`truncated section ${name}`);
    const payload = bytes.subarray(offset, offset + payloadLength);
    offset += payloadLength;
    const data = flags & 1 ? rleDecompress(payload, originalLength) : Uint8Array.from(payload);
    if (data.length !== originalLength) throw new SavestateError(`section ${name} length mismatch`);
    if (crc32(data) !== expectedCrc) throw new SavestateError(`section ${name} CRC mismatch`);
    sections.set(name, data);
  }
  return sections;
}
export function serializeState(sections, metadata = {}) {
  const metaJson = new TextEncoder().encode(JSON.stringify({
    version: SAVESTATE_VERSION,
    createdFrame: metadata.frame ?? 0,
    title: metadata.title ?? "",
    ...metadata,
  }));
  const chunks = [];
  const header = new Uint8Array(16);
  header.set(SAVESTATE_MAGIC, 0);
  const headerView = new DataView(header.buffer);
  headerView.setUint16(8, SAVESTATE_VERSION, true);
  headerView.setUint16(10, sections.size ?? Object.keys(sections).length, true);
  headerView.setUint32(12, metaJson.length, true);
  chunks.push(header);
  chunks.push(metaJson);
  const entries = sections instanceof Map ? sections.entries() : Object.entries(sections);
  for (const [name, data] of entries) {
    chunks.push(encodeSection(name, data instanceof Uint8Array ? data : Uint8Array.from(data)));
  }
  const totalWithoutCrc = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const out = new Uint8Array(totalWithoutCrc + 4);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  const view = new DataView(out.buffer);
  view.setUint32(totalWithoutCrc, crc32(out.subarray(0, totalWithoutCrc)), true);
  return out;
}
export function deserializeState(bytes) {
  if (bytes.length < 20) throw new SavestateError("savestate too short");
  for (let i = 0; i < SAVESTATE_MAGIC.length; i += 1) {
    if (bytes[i] !== SAVESTATE_MAGIC[i]) throw new SavestateError("bad savestate magic");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = view.getUint16(8, true);
  if (version !== SAVESTATE_VERSION) {
    throw new SavestateError(`unsupported savestate version ${version}`);
  }
  const storedCrc = view.getUint32(bytes.length - 4, true);
  const actualCrc = crc32(bytes.subarray(0, bytes.length - 4));
  if (storedCrc !== actualCrc) throw new SavestateError("savestate CRC mismatch (corrupt file)");
  const metaLength = view.getUint32(12, true);
  if (16 + metaLength > bytes.length - 4) throw new SavestateError("truncated savestate metadata");
  const metadata = JSON.parse(new TextDecoder().decode(bytes.subarray(16, 16 + metaLength)));
  const sections = decodeSections(bytes.subarray(0, bytes.length - 4), 16 + metaLength);
  return { version, metadata, sections };
}
export function jsonSection(value) {
  return new TextEncoder().encode(JSON.stringify(value));
}
export function parseJsonSection(bytes) {
  return JSON.parse(new TextDecoder().decode(bytes));
}
export class SavestateSlots {
  constructor(slotCount = 10) {
    this.slotCount = slotCount;
    this.slots = new Array(slotCount).fill(null);
  }
  save(slot, bytes, metadata = {}) {
    this.checkSlot(slot);
    this.slots[slot] = {
      bytes: Uint8Array.from(bytes),
      metadata: { ...metadata },
      savedAtFrame: metadata.frame ?? 0,
    };
    return this.slots[slot].bytes.length;
  }
  load(slot) {
    this.checkSlot(slot);
    if (!this.slots[slot]) throw new SavestateError(`savestate slot ${slot} is empty`);
    return Uint8Array.from(this.slots[slot].bytes);
  }
  has(slot) {
    this.checkSlot(slot);
    return this.slots[slot] !== null;
  }
  clear(slot) {
    this.checkSlot(slot);
    this.slots[slot] = null;
  }
  clearAll() {
    this.slots.fill(null);
  }
  list() {
    return this.slots.map((entry, index) => ({
      slot: index,
      occupied: entry !== null,
      size: entry ? entry.bytes.length : 0,
      frame: entry ? entry.savedAtFrame : null,
      title: entry ? entry.metadata.title ?? "" : "",
    }));
  }
  checkSlot(slot) {
    if (!Number.isInteger(slot) || slot < 0 || slot >= this.slotCount) {
      throw new RangeError(`savestate slot out of range: ${slot}`);
    }
  }
}
export function diffStates(a, b) {
  const differences = [];
  const names = new Set([...a.sections.keys(), ...b.sections.keys()]);
  for (const name of names) {
    const left = a.sections.get(name);
    const right = b.sections.get(name);
    if (!left || !right) {
      differences.push({ section: name, kind: !left ? "added" : "removed" });
      continue;
    }
    if (left.length !== right.length) {
      differences.push({ section: name, kind: "resized", from: left.length, to: right.length });
      continue;
    }
    let changed = 0;
    let firstOffset = -1;
    for (let i = 0; i < left.length; i += 1) {
      if (left[i] !== right[i]) {
        changed += 1;
        if (firstOffset === -1) firstOffset = i;
      }
    }
    if (changed > 0) {
      differences.push({ section: name, kind: "changed", changedBytes: changed, firstOffset });
    }
  }
  return differences;
}
