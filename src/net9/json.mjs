// ProtoJSON mapping: the canonical JSON representation of protobuf
// messages (camelCase names, 64-bit ints as strings, bytes as base64,
// enums by name, special float spellings).

import {
  base64ToBytes,
  bytesToBase64,
  toUint8Array,
} from './wire.mjs';
import {
  INT64_TYPES,
  createMessage,
  enumNameOf,
  enumNumberOf,
  fieldByName,
  isDefaultValue,
} from './descriptor.mjs';
import { CodecError } from './codec.mjs';

function floatToJson(value) {
  if (Number.isNaN(value)) {
    return 'NaN';
  }
  if (value === Infinity) {
    return 'Infinity';
  }
  if (value === -Infinity) {
    return '-Infinity';
  }
  return value;
}

function floatFromJson(value, field) {
  if (typeof value === 'number') {
    return value;
  }
  if (value === 'NaN') {
    return NaN;
  }
  if (value === 'Infinity') {
    return Infinity;
  }
  if (value === '-Infinity') {
    return -Infinity;
  }
  const parsed = Number(value);
  if (Number.isNaN(parsed)) {
    throw new CodecError(`field ${field.name}: bad float ${value}`);
  }
  return parsed;
}

function scalarToJson(type, value, field, options) {
  if (INT64_TYPES.has(type)) {
    return BigInt(value).toString();
  }
  if (type === 'float' || type === 'double') {
    return floatToJson(Number(value));
  }
  if (type === 'bytes') {
    return bytesToBase64(toUint8Array(value), options.urlSafeBase64);
  }
  if (type === 'enum') {
    if (typeof value === 'string') {
      return value;
    }
    return enumNameOf(field.enum, value) ?? value;
  }
  if (type === 'bool') {
    return Boolean(value);
  }
  return value;
}

function scalarFromJson(type, value, field) {
  if (INT64_TYPES.has(type)) {
    if (typeof value === 'bigint') {
      return value;
    }
    if (typeof value === 'number') {
      if (!Number.isSafeInteger(value)) {
        throw new CodecError(
          `field ${field.name}: 64-bit value ${value} is not a safe integer`,
        );
      }
      return BigInt(value);
    }
    if (typeof value === 'string' && /^-?\d+$/.test(value)) {
      return BigInt(value);
    }
    throw new CodecError(`field ${field.name}: bad 64-bit value ${value}`);
  }
  if (type === 'float' || type === 'double') {
    return floatFromJson(value, field);
  }
  if (type === 'bytes') {
    if (value instanceof Uint8Array) {
      return value;
    }
    return base64ToBytes(String(value));
  }
  if (type === 'enum') {
    if (typeof value === 'number') {
      return value;
    }
    const number = enumNumberOf(field.enum, value);
    if (number === undefined) {
      throw new CodecError(
        `field ${field.name}: unknown enum name ${value}`,
      );
    }
    return number;
  }
  if (type === 'bool') {
    if (typeof value !== 'boolean') {
      throw new CodecError(`field ${field.name}: expected JSON bool`);
    }
    return value;
  }
  if (type === 'string') {
    if (typeof value !== 'string') {
      throw new CodecError(`field ${field.name}: expected JSON string`);
    }
    return value;
  }
  const number = Number(value);
  if (!Number.isFinite(number)) {
    throw new CodecError(`field ${field.name}: bad number ${value}`);
  }
  return number;
}

function mapKeyToJson(key, keyType) {
  if (keyType === 'bool') {
    return key ? 'true' : 'false';
  }
  return String(key);
}

function mapKeyFromJson(key, keyType, field) {
  if (keyType === 'string') {
    return key;
  }
  if (keyType === 'bool') {
    if (key !== 'true' && key !== 'false') {
      throw new CodecError(`map field ${field.name}: bad bool key ${key}`);
    }
    return key === 'true';
  }
  if (INT64_TYPES.has(keyType)) {
    return BigInt(key);
  }
  const number = Number(key);
  if (!Number.isInteger(number)) {
    throw new CodecError(`map field ${field.name}: bad numeric key ${key}`);
  }
  return number;
}

export function messageToJson(messageDesc, message, options = {}) {
  const out = {};
  const source = message ?? {};
  for (const field of messageDesc.fields) {
    const value = source[field.name] ?? source[field.jsonName];
    const jsonKey = options.useProtoFieldNames ? field.name : field.jsonName;
    if (value === undefined || value === null) {
      if (options.emitNulls && field.type === 'message' && !field.repeated) {
        out[jsonKey] = null;
      }
      continue;
    }
    if (field.map) {
      const entries = value instanceof Map
        ? [...value.entries()]
        : Object.entries(value);
      if (entries.length === 0 && !options.alwaysEmitDefaults) {
        continue;
      }
      const mapObject = {};
      for (const [key, entryValue] of entries) {
        const jsonEntryKey = mapKeyToJson(key, field.map.keyType);
        if (field.map.valueType === 'message') {
          mapObject[jsonEntryKey] = messageToJson(
            field.map.valueMessage,
            entryValue,
            options,
          );
        } else {
          mapObject[jsonEntryKey] = scalarToJson(
            field.map.valueType,
            entryValue,
            { name: field.name, enum: field.map.valueEnum },
            options,
          );
        }
      }
      out[jsonKey] = mapObject;
      continue;
    }
    if (field.repeated) {
      if (value.length === 0 && !options.alwaysEmitDefaults) {
        continue;
      }
      out[jsonKey] = value.map((element) => (
        field.type === 'message'
          ? messageToJson(field.message, element, options)
          : scalarToJson(field.type, element, field, options)
      ));
      continue;
    }
    if (field.presence === 'implicit' && !field.oneof
      && isDefaultValue(field.type, value)
      && !options.alwaysEmitDefaults) {
      continue;
    }
    out[jsonKey] = field.type === 'message'
      ? messageToJson(field.message, value, options)
      : scalarToJson(field.type, value, field, options);
  }
  return out;
}

export function messageFromJson(messageDesc, json, options = {}) {
  if (!json || typeof json !== 'object' || Array.isArray(json)) {
    throw new CodecError(
      `expected JSON object for message ${messageDesc.name}`,
    );
  }
  const message = createMessage(messageDesc);
  for (const [key, value] of Object.entries(json)) {
    const field = fieldByName(messageDesc, key);
    if (!field) {
      if (options.ignoreUnknownFields) {
        continue;
      }
      throw new CodecError(
        `message ${messageDesc.name} has no JSON field ${key}`,
      );
    }
    if (value === null) {
      if (field.type === 'message' && !field.repeated && !field.map) {
        message[field.name] = undefined;
        continue;
      }
      if (options.ignoreUnknownFields) {
        continue;
      }
      throw new CodecError(`field ${field.name}: null is not allowed here`);
    }
    if (field.map) {
      if (typeof value !== 'object' || Array.isArray(value)) {
        throw new CodecError(`map field ${field.name}: expected object`);
      }
      const map = new Map();
      for (const [entryKey, entryValue] of Object.entries(value)) {
        const coercedKey = mapKeyFromJson(entryKey, field.map.keyType, field);
        const coercedValue = field.map.valueType === 'message'
          ? messageFromJson(field.map.valueMessage, entryValue, options)
          : scalarFromJson(
            field.map.valueType,
            entryValue,
            { name: field.name, enum: field.map.valueEnum },
          );
        map.set(coercedKey, coercedValue);
      }
      message[field.name] = map;
      continue;
    }
    if (field.repeated) {
      if (!Array.isArray(value)) {
        throw new CodecError(`field ${field.name}: expected JSON array`);
      }
      message[field.name] = value.map((element) => (
        field.type === 'message'
          ? messageFromJson(field.message, element, options)
          : scalarFromJson(field.type, element, field)
      ));
      continue;
    }
    message[field.name] = field.type === 'message'
      ? messageFromJson(field.message, value, options)
      : scalarFromJson(field.type, value, field);
    if (field.oneof) {
      message[`$oneof_${field.oneof}`] = field.name;
    }
  }
  return message;
}

export function messageToJsonString(messageDesc, message, options = {}) {
  return JSON.stringify(messageToJson(messageDesc, message, options));
}

export function messageFromJsonString(messageDesc, text, options = {}) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new CodecError(`invalid JSON: ${error.message}`);
  }
  return messageFromJson(messageDesc, parsed, options);
}
