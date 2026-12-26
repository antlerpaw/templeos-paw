import { base64ToBytes, bytesToBase64, crc32 } from "./util.mjs";
export const SAVESTATE_VERSION = 1;
export const SAVESTATE_MAGIC = "TEMPLEOS-PAW-SNES";
function encodeField(value) {
  if (value instanceof Uint8Array) return { $bytes: bytesToBase64(value) };
  if (value instanceof Uint16Array) return { $u16: Array.from(value) };
  if (Array.isArray(value)) {
    if (value.length > 64 && value.every((item) => Number.isInteger(item) && item >= 0 && item <= 255)) {
      return { $bytes: bytesToBase64(Uint8Array.from(value)) };
    }
    return value.map(encodeField);
  }
  if (value && typeof value === "object") {
    const out = {};
    for (const [key, item] of Object.entries(value)) out[key] = encodeField(item);
    return out;
  }
  return value;
}
function decodeField(value) {
  if (Array.isArray(value)) return value.map(decodeField);
  if (value && typeof value === "object") {
    if (typeof value.$bytes === "string") return Array.from(base64ToBytes(value.$bytes));
    if (Array.isArray(value.$u16)) return [...value.$u16];
    const out = {};
    for (const [key, item] of Object.entries(value)) out[key] = decodeField(item);
    return out;
  }
  return value;
}
export function serializeState(systemState) {
  const payload = {
    magic: SAVESTATE_MAGIC,
    version: SAVESTATE_VERSION,
    createdAt: new Date().toISOString(),
    state: encodeField(systemState),
  };
  const json = JSON.stringify(payload);
  const bytes = new TextEncoder().encode(json);
  return {
    json,
    bytes,
    checksum: crc32(bytes),
    size: bytes.length,
  };
}
export function deserializeState(input) {
  let text;
  if (typeof input === "string") text = input;
  else if (input instanceof Uint8Array) text = new TextDecoder().decode(input);
  else if (input && typeof input.json === "string") text = input.json;
  else throw new Error("savestate input must be string, bytes, or serialized object");
  const payload = JSON.parse(text);
  if (payload.magic !== SAVESTATE_MAGIC) throw new Error("invalid savestate magic");
  if (payload.version !== SAVESTATE_VERSION) throw new Error(`unsupported savestate version ${payload.version}`);
  return decodeField(payload.state);
}
export function validateStateShape(state) {
  const required = ["cpu", "bus", "ppu", "apu", "dma", "controllers", "frame"];
  const missing = required.filter((key) => !(key in state));
  return { valid: missing.length === 0, missing };
}
export class SaveStateManager {
  constructor(system) {
    this.system = system;
    this.slots = new Map();
  }
  save(slot = 0) {
    const serialized = serializeState(this.system.snapshot());
    this.slots.set(slot, serialized);
    return { slot, size: serialized.size, checksum: serialized.checksum };
  }
  load(slot = 0) {
    const serialized = this.slots.get(slot);
    if (!serialized) throw new Error(`no savestate in slot ${slot}`);
    const state = deserializeState(serialized);
    const validation = validateStateShape(state);
    if (!validation.valid) throw new Error(`savestate missing: ${validation.missing.join(",")}`);
    this.system.restore(state);
    return { slot, size: serialized.size };
  }
  has(slot = 0) {
    return this.slots.has(slot);
  }
  delete(slot = 0) {
    return this.slots.delete(slot);
  }
  list() {
    return [...this.slots.entries()].map(([slot, value]) => ({
      slot,
      size: value.size,
      checksum: value.checksum,
    }));
  }
  exportSlot(slot = 0) {
    const serialized = this.slots.get(slot);
    if (!serialized) throw new Error(`no savestate in slot ${slot}`);
    return serialized.json;
  }
  importSlot(slot, json) {
    const state = deserializeState(json);
    const validation = validateStateShape(state);
    if (!validation.valid) throw new Error(`savestate missing: ${validation.missing.join(",")}`);
    const bytes = new TextEncoder().encode(json);
    this.slots.set(slot, { json, bytes, checksum: crc32(bytes), size: bytes.length });
    return { slot, size: bytes.length };
  }
}
