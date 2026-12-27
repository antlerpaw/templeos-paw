// Binary savestates with magic, version, ROM identity check and CRC32
// integrity protection over the whole payload.

import { base64ToBytes, bytesToBase64, crc32 } from './util.mjs';

export const SAVESTATE_MAGIC = 'PPSV';
export const SAVESTATE_VERSION = 1;
const HEADER_BYTES = 4 + 2 + 4 + 4;
const CHECKSUM_BYTES = 4;

export class SavestateError extends Error {
  constructor(message) {
    super(message);
    this.name = 'SavestateError';
  }
}

function encodeValue(value) {
  if (value instanceof Uint8Array) {
    return { $bytes: bytesToBase64(value) };
  }
  if (Array.isArray(value)) {
    return value.map((item) => encodeValue(item));
  }
  if (value !== null && typeof value === 'object') {
    const out = {};
    for (const [key, item] of Object.entries(value)) {
      if (item !== undefined && typeof item !== 'function') {
        out[key] = encodeValue(item);
      }
    }
    return out;
  }
  return value;
}

function decodeValue(value) {
  if (Array.isArray(value)) {
    return value.map((item) => decodeValue(item));
  }
  if (value !== null && typeof value === 'object') {
    if (typeof value.$bytes === 'string' && Object.keys(value).length === 1) {
      return base64ToBytes(value.$bytes);
    }
    const out = {};
    for (const [key, item] of Object.entries(value)) {
      out[key] = decodeValue(item);
    }
    return out;
  }
  return value;
}

function textToBytes(text) {
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i += 1) {
    bytes[i] = text.charCodeAt(i) & 0xff;
  }
  return bytes;
}

function bytesToText(bytes) {
  let text = '';
  const chunkSize = 8192;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    text += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return text;
}

export function collectMachineState(machine) {
  return {
    totalCycles: machine.totalCycles,
    cpu: machine.cpu.snapshotState(),
    bus: machine.bus.snapshotState(),
    video: machine.video.snapshotState(),
    audio: machine.audio.snapshotState(),
    timer: machine.timer.snapshotState(),
    serial: machine.serial.snapshotState(),
    joypad: machine.joypad.snapshotState(),
    cartridge: machine.cartridge
      ? machine.cartridge.snapshotState()
      : null,
  };
}

export function applyMachineState(machine, state) {
  machine.totalCycles = state.totalCycles;
  machine.cpu.restoreState(state.cpu);
  machine.bus.restoreState(state.bus);
  machine.video.restoreState(state.video);
  machine.audio.restoreState(state.audio);
  machine.timer.restoreState(state.timer);
  machine.serial.restoreState(state.serial);
  machine.joypad.restoreState(state.joypad);
  if (machine.cartridge && state.cartridge) {
    machine.cartridge.restoreState(state.cartridge);
  }
  machine.wireInterrupts();
}

export function saveState(machine) {
  const state = collectMachineState(machine);
  const payload = textToBytes(JSON.stringify(encodeValue(state)));
  const romCrc = machine.cartridge ? machine.cartridge.romCrc : 0;
  const out = new Uint8Array(HEADER_BYTES + payload.length + CHECKSUM_BYTES);
  for (let i = 0; i < 4; i += 1) {
    out[i] = SAVESTATE_MAGIC.charCodeAt(i);
  }
  out[4] = SAVESTATE_VERSION & 0xff;
  out[5] = (SAVESTATE_VERSION >> 8) & 0xff;
  out[6] = romCrc & 0xff;
  out[7] = (romCrc >> 8) & 0xff;
  out[8] = (romCrc >> 16) & 0xff;
  out[9] = (romCrc >> 24) & 0xff;
  out[10] = payload.length & 0xff;
  out[11] = (payload.length >> 8) & 0xff;
  out[12] = (payload.length >> 16) & 0xff;
  out[13] = (payload.length >> 24) & 0xff;
  out.set(payload, HEADER_BYTES);
  const checksum = crc32(payload);
  const at = HEADER_BYTES + payload.length;
  out[at] = checksum & 0xff;
  out[at + 1] = (checksum >> 8) & 0xff;
  out[at + 2] = (checksum >> 16) & 0xff;
  out[at + 3] = (checksum >> 24) & 0xff;
  return out;
}

export function inspectSaveState(bytes) {
  if (!bytes || bytes.length < HEADER_BYTES + CHECKSUM_BYTES) {
    throw new SavestateError('savestate is too small');
  }
  const magic = bytesToText(bytes.subarray(0, 4));
  if (magic !== SAVESTATE_MAGIC) {
    throw new SavestateError(`bad savestate magic "${magic}"`);
  }
  const version = bytes[4] | (bytes[5] << 8);
  const romCrc =
    (bytes[6] | (bytes[7] << 8) | (bytes[8] << 16) | (bytes[9] << 24)) >>> 0;
  const payloadLength =
    (bytes[10] | (bytes[11] << 8) | (bytes[12] << 16) | (bytes[13] << 24)) >>>
    0;
  if (bytes.length !== HEADER_BYTES + payloadLength + CHECKSUM_BYTES) {
    throw new SavestateError('savestate length does not match its header');
  }
  const payload = bytes.subarray(HEADER_BYTES, HEADER_BYTES + payloadLength);
  const at = HEADER_BYTES + payloadLength;
  const storedChecksum =
    (bytes[at] |
      (bytes[at + 1] << 8) |
      (bytes[at + 2] << 16) |
      (bytes[at + 3] << 24)) >>>
    0;
  const actualChecksum = crc32(payload);
  return {
    magic,
    version,
    romCrc,
    payloadLength,
    checksum: storedChecksum,
    checksumValid: storedChecksum === actualChecksum,
  };
}

export function loadState(machine, bytes, options = {}) {
  const info = inspectSaveState(bytes);
  if (info.version !== SAVESTATE_VERSION) {
    throw new SavestateError(
      `unsupported savestate version ${info.version}`,
    );
  }
  if (!info.checksumValid) {
    throw new SavestateError('savestate checksum mismatch');
  }
  const machineRomCrc = machine.cartridge ? machine.cartridge.romCrc : 0;
  if (options.allowDifferentRom !== true && info.romCrc !== machineRomCrc) {
    throw new SavestateError('savestate belongs to a different ROM');
  }
  const payload = bytes.subarray(
    HEADER_BYTES,
    HEADER_BYTES + info.payloadLength,
  );
  let parsed;
  try {
    parsed = JSON.parse(bytesToText(payload));
  } catch (error) {
    throw new SavestateError(`savestate payload is corrupt: ${error.message}`);
  }
  const state = decodeValue(parsed);
  applyMachineState(machine, state);
  return info;
}

export function saveStateToBase64(machine) {
  return bytesToBase64(saveState(machine));
}

export function loadStateFromBase64(machine, text, options = {}) {
  return loadState(machine, base64ToBytes(text), options);
}
