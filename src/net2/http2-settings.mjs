import { HTTP2_ERROR_CODES, Http2Error } from './errors.mjs';
import {
  HTTP2_MAX_MAX_FRAME_SIZE,
  HTTP2_MAX_WINDOW,
  HTTP2_MIN_MAX_FRAME_SIZE,
  SETTINGS_DEFAULTS,
  SETTINGS_ID,
  settingsName,
} from './http2-constants.mjs';

export function validateSetting(id, value) {
  if (!Number.isInteger(id) || id < 0 || id > 0xffff) {
    throw Http2Error.protocol(`invalid SETTINGS identifier: ${id}`);
  }
  if (!Number.isInteger(value) || value < 0 || value > 0xffffffff) {
    throw Http2Error.protocol(`invalid SETTINGS value for ${settingsName(id)}: ${value}`);
  }
  switch (id) {
    case SETTINGS_ID.ENABLE_PUSH:
      if (value !== 0 && value !== 1) {
        throw Http2Error.protocol(`ENABLE_PUSH must be 0 or 1, got ${value}`);
      }
      break;
    case SETTINGS_ID.INITIAL_WINDOW_SIZE:
      if (value > HTTP2_MAX_WINDOW) {
        throw new Http2Error(
          `INITIAL_WINDOW_SIZE ${value} exceeds 2^31-1`,
          HTTP2_ERROR_CODES.FLOW_CONTROL_ERROR,
          0,
        );
      }
      break;
    case SETTINGS_ID.MAX_FRAME_SIZE:
      if (value < HTTP2_MIN_MAX_FRAME_SIZE || value > HTTP2_MAX_MAX_FRAME_SIZE) {
        throw Http2Error.protocol(
          `MAX_FRAME_SIZE must be ${HTTP2_MIN_MAX_FRAME_SIZE}..${HTTP2_MAX_MAX_FRAME_SIZE}, got ${value}`,
        );
      }
      break;
    case SETTINGS_ID.ENABLE_CONNECT_PROTOCOL:
      if (value !== 0 && value !== 1) {
        throw Http2Error.protocol(`ENABLE_CONNECT_PROTOCOL must be 0 or 1, got ${value}`);
      }
      break;
    case SETTINGS_ID.NO_RFC7540_PRIORITIES:
      if (value !== 0 && value !== 1) {
        throw Http2Error.protocol(`NO_RFC7540_PRIORITIES must be 0 or 1, got ${value}`);
      }
      break;
    default:
      break;
  }
  return true;
}

export function settingsObjectToEntries(object) {
  const entries = [];
  for (const [name, value] of Object.entries(object ?? {})) {
    const id = typeof name === 'number' || /^\d+$/.test(name)
      ? Number(name)
      : SETTINGS_ID[name.toUpperCase()];
    if (id === undefined) {
      throw Http2Error.protocol(`unknown SETTINGS name: ${name}`);
    }
    if (value === Infinity || value === null || value === undefined) {
      continue;
    }
    validateSetting(id, value);
    entries.push({ id, name: settingsName(id), value });
  }
  entries.sort((a, b) => a.id - b.id);
  return entries;
}

export function encodeSettingsPayload(entries) {
  const normalized = Array.isArray(entries) ? entries : settingsObjectToEntries(entries);
  const buffer = Buffer.alloc(normalized.length * 6);
  normalized.forEach((entry, i) => {
    const id = entry.id ?? SETTINGS_ID[String(entry.name).toUpperCase()];
    validateSetting(id, entry.value);
    buffer.writeUInt16BE(id, i * 6);
    buffer.writeUInt32BE(entry.value, i * 6 + 2);
  });
  return buffer;
}

export function decodeSettingsPayload(payload) {
  if (payload.length % 6 !== 0) {
    throw Http2Error.frameSize(
      `SETTINGS payload length ${payload.length} is not a multiple of 6`,
      0,
    );
  }
  const entries = [];
  for (let offset = 0; offset < payload.length; offset += 6) {
    const id = payload.readUInt16BE(offset);
    const value = payload.readUInt32BE(offset + 2);
    validateSetting(id, value);
    entries.push({ id, name: settingsName(id), value });
  }
  return entries;
}

export class Settings {
  constructor(initial = {}) {
    this.values = { ...SETTINGS_DEFAULTS };
    this.applyObject(initial);
  }

  applyObject(object) {
    const changes = [];
    for (const entry of settingsObjectToEntries(object)) {
      changes.push(this.applyEntry(entry));
    }
    return changes;
  }

  applyEntries(entries) {
    return entries.map((entry) => this.applyEntry(entry));
  }

  applyEntry(entry) {
    const id = entry.id ?? SETTINGS_ID[String(entry.name).toUpperCase()];
    validateSetting(id, entry.value);
    const name = settingsName(id);
    const previous = this.values[name];
    if (Object.hasOwn(SETTINGS_DEFAULTS, name)) {
      this.values[name] = entry.value;
    } else {
      this.values[name] = entry.value;
    }
    return { id, name, value: entry.value, previous };
  }

  get(name) {
    const key = typeof name === 'number' ? settingsName(name) : String(name).toUpperCase();
    return this.values[key];
  }

  toObject() {
    return { ...this.values };
  }

  diffFromDefaults() {
    const diff = {};
    for (const [name, value] of Object.entries(this.values)) {
      if (value !== SETTINGS_DEFAULTS[name] && value !== Infinity) {
        diff[name] = value;
      }
    }
    return diff;
  }

  encodePayload(onlyDiff = true) {
    return encodeSettingsPayload(onlyDiff ? this.diffFromDefaults() : this.values);
  }

  clone() {
    const copy = new Settings();
    copy.values = { ...this.values };
    return copy;
  }
}

export class SettingsManager {
  constructor(localInitial = {}) {
    this.local = new Settings(localInitial);
    this.remote = new Settings();
    this.pendingLocal = null;
    this.ackCount = 0;
    this.receivedCount = 0;
  }

  buildLocalFramePayload(object = null) {
    if (object) {
      this.local.applyObject(object);
    }
    const payload = this.local.encodePayload(true);
    this.pendingLocal = this.local.clone();
    return payload;
  }

  receiveAck() {
    if (!this.pendingLocal) {
      throw Http2Error.protocol('received SETTINGS ACK with no pending SETTINGS');
    }
    this.pendingLocal = null;
    this.ackCount += 1;
    return { acked: true, ackCount: this.ackCount };
  }

  receiveRemote(entries) {
    const changes = this.remote.applyEntries(entries);
    this.receivedCount += 1;
    return changes;
  }

  get remoteInitialWindow() {
    return this.remote.get('INITIAL_WINDOW_SIZE');
  }

  get localInitialWindow() {
    return this.local.get('INITIAL_WINDOW_SIZE');
  }

  get remoteMaxFrameSize() {
    return this.remote.get('MAX_FRAME_SIZE');
  }

  get localMaxFrameSize() {
    return this.local.get('MAX_FRAME_SIZE');
  }
}
