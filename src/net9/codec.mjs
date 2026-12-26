// Descriptor-driven protobuf message codec.
// Encodes plain JS objects to wire bytes and back, honouring proto3
// default omission, packed repeated fields, maps, oneofs, nested
// messages, enums and unknown-field preservation.

import {
  ByteReader,
  ByteWriter,
  WIRE_FIXED32,
  WIRE_FIXED64,
  WIRE_LENGTH,
  WIRE_VARINT,
  WireError,
  isPackableType,
  toUint8Array,
  wireTypeForType,
} from './wire.mjs';
import {
  createMessage,
  defaultValueForType,
  enumNameOf,
  enumNumberOf,
  isDefaultValue,
} from './descriptor.mjs';

export class CodecError extends Error {
  constructor(message) {
    super(message);
    this.name = 'CodecError';
  }
}

function coerceBigInt(value, field) {
  if (typeof value === 'bigint') {
    return value;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return BigInt(Math.trunc(value));
  }
  if (typeof value === 'string' && /^-?\d+$/.test(value.trim())) {
    return BigInt(value.trim());
  }
  throw new CodecError(
    `field ${field.name} expects a 64-bit integer, got ${typeof value}`,
  );
}

function checkIntRange(value, min, max, field) {
  const number = Number(value);
  if (!Number.isInteger(number) || number < min || number > max) {
    throw new CodecError(
      `field ${field.name} value ${value} outside [${min}, ${max}]`,
    );
  }
  return number;
}

export function writeScalar(writer, type, value, field) {
  switch (type) {
    case 'int32':
      writer.int32(checkIntRange(value, -2147483648, 2147483647, field));
      return;
    case 'int64':
      writer.int64(coerceBigInt(value, field));
      return;
    case 'uint32':
      writer.uint32(checkIntRange(value, 0, 4294967295, field));
      return;
    case 'uint64':
      writer.uint64(coerceBigInt(value, field));
      return;
    case 'sint32':
      writer.sint32(checkIntRange(value, -2147483648, 2147483647, field));
      return;
    case 'sint64':
      writer.sint64(coerceBigInt(value, field));
      return;
    case 'fixed32':
      writer.fixed32(checkIntRange(value, 0, 4294967295, field));
      return;
    case 'fixed64':
      writer.fixed64(coerceBigInt(value, field));
      return;
    case 'sfixed32':
      writer.sfixed32(checkIntRange(value, -2147483648, 2147483647, field));
      return;
    case 'sfixed64':
      writer.sfixed64(coerceBigInt(value, field));
      return;
    case 'bool':
      writer.bool(Boolean(value));
      return;
    case 'enum': {
      const number = typeof value === 'string'
        ? enumNumberOf(field.enum, value)
        : value;
      if (number === undefined) {
        throw new CodecError(
          `field ${field.name} has unknown enum name ${value}`,
        );
      }
      writer.enumValue(checkIntRange(number, -2147483648, 2147483647, field));
      return;
    }
    case 'float':
      writer.float(Number(value));
      return;
    case 'double':
      writer.double(Number(value));
      return;
    default:
      throw new CodecError(`type ${type} is not a scalar wire type`);
  }
}

export function readScalar(reader, type, field) {
  switch (type) {
    case 'int32':
      return reader.int32();
    case 'int64':
      return reader.int64();
    case 'uint32':
      return reader.uint32();
    case 'uint64':
      return reader.uint64();
    case 'sint32':
      return reader.sint32();
    case 'sint64':
      return reader.sint64();
    case 'fixed32':
      return reader.fixed32();
    case 'fixed64':
      return reader.fixed64();
    case 'sfixed32':
      return reader.sfixed32();
    case 'sfixed64':
      return reader.sfixed64();
    case 'bool':
      return reader.bool();
    case 'enum':
      return reader.enumValue();
    case 'float':
      return reader.float();
    case 'double':
      return reader.double();
    default:
      throw new CodecError(
        `field ${field?.name ?? '?'} type ${type} is not scalar`,
      );
  }
}

function encodeSingleField(writer, field, value, options) {
  if (field.type === 'message' || field.type === 'group') {
    if (!field.message) {
      throw new CodecError(
        `field ${field.name} has no linked message descriptor`,
      );
    }
    const payload = encodeMessage(field.message, value ?? {}, options);
    writer.bytesField(field.number, payload);
    return;
  }
  if (field.type === 'string') {
    writer.stringField(field.number, String(value));
    return;
  }
  if (field.type === 'bytes') {
    writer.bytesField(field.number, toUint8Array(value));
    return;
  }
  writer.tag(field.number, wireTypeForType(field.type));
  writeScalar(writer, field.type, value, field);
}

function encodeMapEntry(writer, field, key, value, options) {
  const entry = new ByteWriter();
  const keyField = { name: 'key', number: 1, type: field.map.keyType };
  const valueField = {
    name: 'value',
    number: 2,
    type: field.map.valueType,
    message: field.map.valueMessage,
    enum: field.map.valueEnum,
  };
  if (!isDefaultValue(field.map.keyType, key)) {
    encodeSingleField(entry, keyField, key, options);
  }
  if (field.map.valueType === 'message') {
    encodeSingleField(entry, valueField, value ?? {}, options);
  } else if (!isDefaultValue(field.map.valueType, value)) {
    encodeSingleField(entry, valueField, value, options);
  }
  writer.bytesField(field.number, entry.finish());
}

function mapEntriesOf(value, field) {
  if (value instanceof Map) {
    return [...value.entries()];
  }
  if (value && typeof value === 'object') {
    return Object.entries(value).map(([key, entryValue]) => {
      let coercedKey = key;
      if (field.map.keyType === 'bool') {
        coercedKey = key === 'true';
      } else if (field.map.keyType !== 'string') {
        coercedKey = /64$/.test(field.map.keyType) ? BigInt(key) : Number(key);
      }
      return [coercedKey, entryValue];
    });
  }
  throw new CodecError(`map field ${field.name} expects a Map or object`);
}

export function encodeMessage(messageDesc, message, options = {}) {
  if (!messageDesc || messageDesc.kind !== 'message') {
    throw new CodecError('encodeMessage requires a message descriptor');
  }
  const source = message ?? {};
  const writer = new ByteWriter(options.capacity ?? 128);
  const oneofSeen = new Map();
  for (const field of messageDesc.fields) {
    let value = source[field.name];
    if (value === undefined && field.jsonName !== field.name) {
      value = source[field.jsonName];
    }
    if (field.oneof && value !== undefined && value !== null) {
      if (oneofSeen.has(field.oneof)) {
        throw new CodecError(
          `oneof ${field.oneof} of ${messageDesc.name} sets both `
          + `${oneofSeen.get(field.oneof)} and ${field.name}`,
        );
      }
      oneofSeen.set(field.oneof, field.name);
    }
    if (value === undefined || value === null) {
      if (field.required && options.strictRequired) {
        throw new CodecError(
          `required field ${messageDesc.name}.${field.name} is missing`,
        );
      }
      continue;
    }
    if (field.map) {
      for (const [key, entryValue] of mapEntriesOf(value, field)) {
        encodeMapEntry(writer, field, key, entryValue, options);
      }
      continue;
    }
    if (field.repeated) {
      if (!Array.isArray(value)) {
        throw new CodecError(
          `repeated field ${field.name} expects an array`,
        );
      }
      if (value.length === 0) {
        continue;
      }
      if (field.packed && isPackableType(field.type)) {
        writer.packed(field.number, (inner) => {
          for (const element of value) {
            writeScalar(inner, field.type, element, field);
          }
        });
      } else {
        for (const element of value) {
          encodeSingleField(writer, field, element, options);
        }
      }
      continue;
    }
    const implicitPresence = field.presence === 'implicit' && !field.oneof;
    if (implicitPresence && isDefaultValue(field.type, value)
      && !options.alwaysEmitDefaults) {
      continue;
    }
    encodeSingleField(writer, field, value, options);
  }
  if (options.preserveUnknown !== false && Array.isArray(source.$unknown)) {
    for (const unknown of source.$unknown) {
      writer.unknownField(unknown);
    }
  }
  return writer.finish();
}

function decodeMapEntry(field, payload, options) {
  const reader = new ByteReader(payload);
  let key = defaultValueForType(field.map.keyType);
  let value = field.map.valueType === 'message'
    ? createMessage(field.map.valueMessage)
    : defaultValueForType(field.map.valueType);
  while (!reader.eof()) {
    const { fieldNumber, wireType } = reader.tag();
    if (fieldNumber === 1) {
      key = decodeFieldValue(
        { name: 'key', type: field.map.keyType },
        reader,
        wireType,
        options,
      );
    } else if (fieldNumber === 2) {
      value = decodeFieldValue(
        {
          name: 'value',
          type: field.map.valueType,
          message: field.map.valueMessage,
          enum: field.map.valueEnum,
        },
        reader,
        wireType,
        options,
      );
    } else {
      reader.skip(wireType);
    }
  }
  return [key, value];
}

function decodeFieldValue(field, reader, wireType, options) {
  const expected = wireTypeForType(field.type);
  if (wireType !== expected) {
    throw new CodecError(
      `field ${field.name} arrived with wire type ${wireType}, `
      + `expected ${expected}`,
    );
  }
  if (field.type === 'string') {
    return reader.string(options.strictUtf8 !== false);
  }
  if (field.type === 'bytes') {
    return reader.bytes();
  }
  if (field.type === 'message' || field.type === 'group') {
    if (!field.message) {
      throw new CodecError(
        `field ${field.name} has no linked message descriptor`,
      );
    }
    return decodeMessage(field.message, reader.bytes(), options);
  }
  return readScalar(reader, field.type, field);
}

function decodePacked(field, reader, options) {
  const sub = reader.subReader();
  const values = [];
  while (!sub.eof()) {
    values.push(readScalar(sub, field.type, field));
  }
  void options;
  return values;
}

export function decodeMessage(messageDesc, bytes, options = {}) {
  if (!messageDesc || messageDesc.kind !== 'message') {
    throw new CodecError('decodeMessage requires a message descriptor');
  }
  const reader = new ByteReader(toUint8Array(bytes));
  const message = createMessage(messageDesc);
  const unknown = [];
  const seenRequired = new Set();
  while (!reader.eof()) {
    const { fieldNumber, wireType } = reader.tag();
    const field = messageDesc.fieldsByNumber.get(fieldNumber);
    if (!field) {
      unknown.push(reader.readUnknown(fieldNumber, wireType));
      continue;
    }
    if (field.required) {
      seenRequired.add(field.name);
    }
    if (field.map) {
      if (wireType !== WIRE_LENGTH) {
        throw new CodecError(
          `map field ${field.name} must be length-delimited`,
        );
      }
      const [key, value] = decodeMapEntry(field, reader.bytes(), options);
      message[field.name].set(key, value);
      continue;
    }
    if (field.repeated && isPackableType(field.type)
      && wireType === WIRE_LENGTH) {
      message[field.name].push(...decodePacked(field, reader, options));
      continue;
    }
    const value = decodeFieldValue(field, reader, wireType, options);
    if (field.oneof) {
      for (const sibling of messageDesc.oneofs.get(field.oneof) ?? []) {
        if (sibling.name !== field.name) {
          message[sibling.name] = undefined;
        }
      }
      message[field.name] = value;
      message[`$oneof_${field.oneof}`] = field.name;
      continue;
    }
    if (field.repeated) {
      message[field.name].push(value);
    } else if (field.type === 'message' && message[field.name]) {
      message[field.name] = mergeMessages(
        field.message,
        message[field.name],
        value,
      );
    } else {
      message[field.name] = value;
    }
  }
  if (options.strictRequired) {
    for (const field of messageDesc.fields) {
      if (field.required && !seenRequired.has(field.name)) {
        throw new CodecError(
          `required field ${messageDesc.name}.${field.name} missing on wire`,
        );
      }
    }
  }
  if (unknown.length > 0 && options.preserveUnknown !== false) {
    message.$unknown = unknown;
  }
  return message;
}

export function mergeMessages(messageDesc, target, source) {
  const out = { ...target };
  for (const field of messageDesc.fields) {
    const value = source[field.name];
    if (value === undefined || value === null) {
      continue;
    }
    if (field.map) {
      const merged = new Map(out[field.name] ?? []);
      for (const [key, entryValue] of value) {
        merged.set(key, entryValue);
      }
      out[field.name] = merged;
    } else if (field.repeated) {
      out[field.name] = [...(out[field.name] ?? []), ...value];
    } else if (field.type === 'message' && out[field.name]) {
      out[field.name] = mergeMessages(field.message, out[field.name], value);
    } else {
      out[field.name] = value;
    }
  }
  const unknown = [...(target.$unknown ?? []), ...(source.$unknown ?? [])];
  if (unknown.length > 0) {
    out.$unknown = unknown;
  }
  return out;
}

export function cloneMessage(messageDesc, message) {
  const bytes = encodeMessage(messageDesc, message);
  return decodeMessage(messageDesc, bytes);
}

export function messageEquals(messageDesc, a, b) {
  const left = encodeMessage(messageDesc, a);
  const right = encodeMessage(messageDesc, b);
  if (left.length !== right.length) {
    return false;
  }
  for (let i = 0; i < left.length; i += 1) {
    if (left[i] !== right[i]) {
      return false;
    }
  }
  return true;
}

export function validateMessage(messageDesc, message, path = '') {
  const problems = [];
  if (!message || typeof message !== 'object') {
    return [`${path || messageDesc.name}: not an object`];
  }
  const knownNames = new Set();
  for (const field of messageDesc.fields) {
    knownNames.add(field.name);
    knownNames.add(field.jsonName);
    const value = message[field.name] ?? message[field.jsonName];
    const fieldPath = path ? `${path}.${field.name}` : field.name;
    if (field.required && (value === undefined || value === null)) {
      problems.push(`${fieldPath}: required field missing`);
      continue;
    }
    if (value === undefined || value === null) {
      continue;
    }
    if (field.map) {
      try {
        for (const [, entryValue] of mapEntriesOf(value, field)) {
          if (field.map.valueType === 'message') {
            problems.push(...validateMessage(
              field.map.valueMessage,
              entryValue,
              fieldPath,
            ));
          }
        }
      } catch (error) {
        problems.push(`${fieldPath}: ${error.message}`);
      }
      continue;
    }
    const elements = field.repeated ? value : [value];
    if (field.repeated && !Array.isArray(value)) {
      problems.push(`${fieldPath}: repeated field is not an array`);
      continue;
    }
    for (const element of elements) {
      if (field.type === 'message') {
        problems.push(
          ...validateMessage(field.message, element, fieldPath),
        );
      } else if (field.type === 'string' && typeof element !== 'string') {
        problems.push(`${fieldPath}: expected string`);
      } else if (field.type === 'bool' && typeof element !== 'boolean') {
        problems.push(`${fieldPath}: expected bool`);
      } else if (field.type === 'bytes'
        && !(element instanceof Uint8Array)) {
        problems.push(`${fieldPath}: expected Uint8Array`);
      } else if (field.type === 'enum' && typeof element === 'string'
        && enumNumberOf(field.enum, element) === undefined) {
        problems.push(`${fieldPath}: unknown enum name ${element}`);
      }
    }
  }
  for (const key of Object.keys(message)) {
    if (key === '$unknown' || key.startsWith('$oneof_')) {
      continue;
    }
    if (!knownNames.has(key)) {
      problems.push(`${path || messageDesc.name}: unknown property ${key}`);
    }
  }
  return problems;
}

export function whichOneof(messageDesc, message, oneofName) {
  const marker = message[`$oneof_${oneofName}`];
  if (marker) {
    return marker;
  }
  for (const field of messageDesc.oneofs.get(oneofName) ?? []) {
    if (message[field.name] !== undefined && message[field.name] !== null) {
      return field.name;
    }
  }
  return null;
}

export function hasField(messageDesc, message, fieldName) {
  const field = messageDesc.fieldsByName.get(fieldName);
  if (!field) {
    throw new CodecError(`no field ${fieldName} on ${messageDesc.name}`);
  }
  const value = message[field.name];
  if (value === undefined || value === null) {
    return false;
  }
  if (field.repeated || field.map) {
    return value.size !== undefined ? value.size > 0 : value.length > 0;
  }
  if (field.presence === 'implicit') {
    return !isDefaultValue(field.type, value);
  }
  return true;
}

export function clearField(messageDesc, message, fieldName) {
  const field = messageDesc.fieldsByName.get(fieldName);
  if (!field) {
    throw new CodecError(`no field ${fieldName} on ${messageDesc.name}`);
  }
  if (field.map) {
    message[field.name] = new Map();
  } else if (field.repeated) {
    message[field.name] = [];
  } else if (field.presence === 'explicit') {
    message[field.name] = undefined;
  } else {
    message[field.name] = defaultValueForType(field.type);
  }
  if (field.oneof) {
    delete message[`$oneof_${field.oneof}`];
  }
  return message;
}

export function enumToName(field, value) {
  return enumNameOf(field.enum, value) ?? value;
}

export function serializedSize(messageDesc, message, options = {}) {
  return encodeMessage(messageDesc, message, options).length;
}

export { WIRE_FIXED32, WIRE_FIXED64, WIRE_VARINT, WireError };
