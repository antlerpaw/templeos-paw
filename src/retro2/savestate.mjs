import { crc32, rleEncode, rleDecode, asciiToBytes, readU32LE, writeU32LE, concatBytes } from "./util.mjs";
export const STATE_MAGIC = "PAWS";
export const STATE_VERSION = 2;
const SECTION_IDS = {
  cpu: 1,
  ram: 2,
  video: 3,
  audio: 4,
  cartridge: 5,
  input: 6,
  meta: 7,
};
const SECTION_NAMES = Object.fromEntries(Object.entries(SECTION_IDS).map(([name, id]) => [id, name]));
export class SavestateError extends Error {
  constructor(message) {
    super(message);
    this.name = "SavestateError";
  }
}
function encodeJsonSection(value) {
  const text = JSON.stringify(value, (key, item) => {
    if (item instanceof Uint8Array || item instanceof Uint16Array || item instanceof Int16Array) {
      return { __typed: item.constructor.name, data: Array.from(item) };
    }
    return item;
  });
  return asciiToBytes(text);
}
function decodeJsonSection(bytes) {
  let text = "";
  for (let i = 0; i < bytes.length; i += 1) text += String.fromCharCode(bytes[i]);
  return JSON.parse(text, (key, item) => {
    if (item && typeof item === "object" && item.__typed) {
      if (item.__typed === "Uint8Array") return Uint8Array.from(item.data);
      if (item.__typed === "Uint16Array") return Uint16Array.from(item.data);
      if (item.__typed === "Int16Array") return Int16Array.from(item.data);
    }
    return item;
  });
}
export function encodeSection(name, payload, compress = true) {
  const id = SECTION_IDS[name];
  if (id === undefined) throw new SavestateError(`unknown section ${name}`);
  const stored = compress ? rleEncode(payload) : payload;
  const header = new Uint8Array(14);
  header[0] = id;
  header[1] = compress ? 1 : 0;
  writeU32LE(header, 2, payload.length);
  writeU32LE(header, 6, stored.length);
  writeU32LE(header, 10, crc32(payload));
  return concatBytes([header, stored]);
}
export function decodeSections(bytes, offset) {
  const sections = {};
  let pos = offset;
  while (pos < bytes.length) {
    if (pos + 14 > bytes.length) throw new SavestateError("truncated section header");
    const id = bytes[pos];
    const compressed = bytes[pos + 1] === 1;
    const rawLength = readU32LE(bytes, pos + 2);
    const storedLength = readU32LE(bytes, pos + 6);
    const expectedCrc = readU32LE(bytes, pos + 10);
    pos += 14;
    if (pos + storedLength > bytes.length) throw new SavestateError("truncated section payload");
    const stored = bytes.subarray(pos, pos + storedLength);
    pos += storedLength;
    const payload = compressed ? rleDecode(stored, rawLength) : Uint8Array.from(stored);
    if (payload.length !== rawLength) throw new SavestateError("section length mismatch");
    if (crc32(payload) !== expectedCrc) {
      throw new SavestateError(`CRC mismatch in section ${SECTION_NAMES[id] || id}`);
    }
    const name = SECTION_NAMES[id];
    if (!name) throw new SavestateError(`unknown section id ${id}`);
    sections[name] = payload;
  }
  return sections;
}
export function serializeState(state, options = {}) {
  const meta = {
    version: STATE_VERSION,
    createdAt: options.createdAt || null,
    title: options.title || "",
    frame: state.video ? state.video.frame : 0,
    cycles: state.cpu ? state.cpu.cycles : 0,
    note: options.note || "",
    frameCount: state.frameCount || 0,
    totalCycles: state.totalCycles || 0,
  };
  const header = new Uint8Array(12);
  header.set(asciiToBytes(STATE_MAGIC), 0);
  header[4] = STATE_VERSION;
  header[5] = 0;
  writeU32LE(header, 6, 0);
  header[10] = 0;
  header[11] = 0;
  const parts = [header];
  parts.push(encodeSection("meta", encodeJsonSection(meta)));
  if (state.cpu) parts.push(encodeSection("cpu", encodeJsonSection(state.cpu)));
  if (state.ram) parts.push(encodeSection("ram", state.ram));
  if (state.video) parts.push(encodeSection("video", encodeJsonSection(state.video)));
  if (state.audio) parts.push(encodeSection("audio", encodeJsonSection(state.audio)));
  if (state.cartridge) parts.push(encodeSection("cartridge", encodeJsonSection(state.cartridge)));
  if (state.input) parts.push(encodeSection("input", encodeJsonSection(state.input)));
  const body = concatBytes(parts);
  const totalCrc = crc32(body.subarray(12));
  writeU32LE(body, 6, totalCrc);
  return body;
}
export function deserializeState(bytes) {
  if (bytes.length < 12) throw new SavestateError("savestate too small");
  const magic = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  if (magic !== STATE_MAGIC) throw new SavestateError(`bad savestate magic ${magic}`);
  const version = bytes[4];
  if (version > STATE_VERSION) throw new SavestateError(`unsupported savestate version ${version}`);
  const expectedCrc = readU32LE(bytes, 6);
  const actualCrc = crc32(bytes.subarray(12));
  if (expectedCrc !== actualCrc) throw new SavestateError("savestate CRC mismatch");
  const sections = decodeSections(bytes, 12);
  const state = {};
  if (sections.meta) state.meta = decodeJsonSection(sections.meta);
  if (sections.cpu) state.cpu = decodeJsonSection(sections.cpu);
  if (sections.ram) state.ram = sections.ram;
  if (sections.video) state.video = decodeJsonSection(sections.video);
  if (sections.audio) state.audio = decodeJsonSection(sections.audio);
  if (sections.cartridge) state.cartridge = decodeJsonSection(sections.cartridge);
  if (sections.input) state.input = decodeJsonSection(sections.input);
  if (state.meta) {
    state.frameCount = state.meta.frameCount || 0;
    state.totalCycles = state.meta.totalCycles || 0;
  }
  return state;
}
export function inspectState(bytes) {
  const state = deserializeState(bytes);
  return {
    meta: state.meta || {},
    sections: Object.keys(state),
    size: bytes.length,
    ramBytes: state.ram ? state.ram.length : 0,
    cpuPc: state.cpu ? state.cpu.pc : null,
    frame: state.meta ? state.meta.frame : null,
  };
}
export class SavestateSlots {
  constructor(slotCount = 10) {
    this.slotCount = slotCount;
    this.slots = new Array(slotCount).fill(null);
  }
  save(slot, bytes, note = "") {
    this.checkSlot(slot);
    this.slots[slot] = { bytes: Uint8Array.from(bytes), note, savedAt: Date.now() };
    return slot;
  }
  load(slot) {
    this.checkSlot(slot);
    if (!this.slots[slot]) throw new SavestateError(`slot ${slot} is empty`);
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
    return this.slots.map((entry, slot) => {
      if (!entry) return { slot, empty: true };
      let info = null;
      try {
        info = inspectState(entry.bytes);
      } catch {
        info = null;
      }
      return { slot, empty: false, size: entry.bytes.length, note: entry.note, savedAt: entry.savedAt, info };
    });
  }
  checkSlot(slot) {
    if (!Number.isInteger(slot) || slot < 0 || slot >= this.slotCount) {
      throw new SavestateError(`slot out of range: ${slot}`);
    }
  }
  exportAll() {
    const exported = {};
    for (let i = 0; i < this.slotCount; i += 1) {
      if (this.slots[i]) exported[i] = Array.from(this.slots[i].bytes);
    }
    return exported;
  }
  importAll(exported) {
    for (const [slotText, bytes] of Object.entries(exported)) {
      const slot = Number(slotText);
      this.checkSlot(slot);
      this.slots[slot] = { bytes: Uint8Array.from(bytes), note: "imported", savedAt: Date.now() };
    }
  }
}
export class RewindBuffer {
  constructor(capacity = 600) {
    this.capacity = capacity;
    this.frames = [];
  }
  push(bytes) {
    this.frames.push(Uint8Array.from(bytes));
    if (this.frames.length > this.capacity) this.frames.shift();
  }
  pop() {
    return this.frames.pop() || null;
  }
  peekBack(steps = 1) {
    const index = this.frames.length - steps;
    if (index < 0) return null;
    return Uint8Array.from(this.frames[index]);
  }
  get length() {
    return this.frames.length;
  }
  clear() {
    this.frames.length = 0;
  }
  totalBytes() {
    let total = 0;
    for (const frame of this.frames) total += frame.length;
    return total;
  }
}
export function diffStates(before, after) {
  const differences = [];
  const compareBytes = (name, a, b) => {
    if (!a || !b) {
      if (a !== b) differences.push({ section: name, kind: "presence" });
      return;
    }
    let changed = 0;
    let firstChange = -1;
    const length = Math.max(a.length, b.length);
    for (let i = 0; i < length; i += 1) {
      if (a[i] !== b[i]) {
        changed += 1;
        if (firstChange === -1) firstChange = i;
      }
    }
    if (changed > 0) differences.push({ section: name, kind: "bytes", changed, firstChange });
  };
  compareBytes("ram", before.ram, after.ram);
  if (before.cpu && after.cpu) {
    for (const key of Object.keys(after.cpu)) {
      if (before.cpu[key] !== after.cpu[key]) {
        differences.push({ section: "cpu", kind: "field", field: key, before: before.cpu[key], after: after.cpu[key] });
      }
    }
  }
  if (before.video && after.video) {
    compareBytes("video.vram", before.video.vram, after.video.vram);
    compareBytes("video.oam", before.video.oam, after.video.oam);
    if (before.video.frame !== after.video.frame) {
      differences.push({ section: "video", kind: "field", field: "frame", before: before.video.frame, after: after.video.frame });
    }
  }
  return differences;
}
export function migrateState(state) {
  if (!state.meta) state.meta = { version: 1 };
  if (state.meta.version === 1) {
    if (state.cpu && state.cpu.waiting === undefined) state.cpu.waiting = false;
    if (state.video && state.video.brightness === undefined) state.video.brightness = 255;
    state.meta.version = STATE_VERSION;
    state.meta.migrated = true;
  }
  return state;
}
