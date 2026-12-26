// Descriptor model for protobuf messages, enums and gRPC services.
// Descriptors are plain objects normalized and validated here, then
// consumed by the codec, the .proto parser/codegen and the runtime.

import { isPackableType, isValidFieldNumber } from './wire.mjs';

export const SCALAR_TYPES = Object.freeze([
  'double',
  'float',
  'int32',
  'int64',
  'uint32',
  'uint64',
  'sint32',
  'sint64',
  'fixed32',
  'fixed64',
  'sfixed32',
  'sfixed64',
  'bool',
  'string',
  'bytes',
]);

export const ALL_TYPES = Object.freeze([
  ...SCALAR_TYPES,
  'enum',
  'message',
  'group',
]);

export const INT64_TYPES = new Set([
  'int64',
  'uint64',
  'sint64',
  'fixed64',
  'sfixed64',
]);

export const MAP_KEY_TYPES = new Set([
  'int32',
  'int64',
  'uint32',
  'uint64',
  'sint32',
  'sint64',
  'fixed32',
  'fixed64',
  'sfixed32',
  'sfixed64',
  'bool',
  'string',
]);

export class DescriptorError extends Error {
  constructor(message) {
    super(message);
    this.name = 'DescriptorError';
  }
}

export function jsonNameFor(fieldName) {
  let out = '';
  let capitalizeNext = false;
  for (const ch of String(fieldName)) {
    if (ch === '_') {
      capitalizeNext = true;
      continue;
    }
    out += capitalizeNext ? ch.toUpperCase() : ch;
    capitalizeNext = false;
  }
  return out;
}

export function defaultValueForType(type) {
  switch (type) {
    case 'string':
      return '';
    case 'bytes':
      return new Uint8Array(0);
    case 'bool':
      return false;
    case 'enum':
      return 0;
    case 'message':
    case 'group':
      return null;
    default:
      return INT64_TYPES.has(type) ? 0n : 0;
  }
}

export function isDefaultValue(type, value) {
  if (value === undefined || value === null) {
    return true;
  }
  if (type === 'string') {
    return value === '';
  }
  if (type === 'bytes') {
    return value.length === 0;
  }
  if (type === 'bool') {
    return value === false;
  }
  if (typeof value === 'bigint') {
    return value === 0n;
  }
  return value === 0;
}

function normalizeEnumValues(values, owner) {
  if (!values) {
    return null;
  }
  const byName = {};
  const byNumber = {};
  const entries = Array.isArray(values)
    ? values.map((entry) => [entry.name, entry.number])
    : Object.entries(values);
  for (const [name, number] of entries) {
    if (!Number.isInteger(number)) {
      throw new DescriptorError(
        `enum ${owner} value ${name} has non-integer number`,
      );
    }
    byName[name] = number;
    if (!(number in byNumber)) {
      byNumber[number] = name;
    }
  }
  return { byName, byNumber };
}

export function defineEnum(name, values, options = {}) {
  const normalized = normalizeEnumValues(values, name);
  if (!normalized || Object.keys(normalized.byName).length === 0) {
    throw new DescriptorError(`enum ${name} must declare values`);
  }
  const allowAlias = options.allowAlias === true;
  const seenNumbers = new Set();
  for (const number of Object.values(normalized.byName)) {
    if (seenNumbers.has(number) && !allowAlias) {
      throw new DescriptorError(
        `enum ${name} reuses number ${number} without allow_alias`,
      );
    }
    seenNumbers.add(number);
  }
  return {
    kind: 'enum',
    name,
    fullName: options.fullName ?? name,
    values: normalized.byName,
    namesByNumber: normalized.byNumber,
    options: { ...options },
  };
}

export function enumNameOf(enumDesc, number) {
  if (!enumDesc) {
    return undefined;
  }
  const table = enumDesc.namesByNumber ?? {};
  return table[number];
}

export function enumNumberOf(enumDesc, name) {
  if (!enumDesc) {
    return undefined;
  }
  const table = enumDesc.values ?? enumDesc.byName ?? {};
  return table[name];
}

function normalizeField(raw, messageName, syntax) {
  if (!raw || typeof raw !== 'object') {
    throw new DescriptorError(`message ${messageName} has a non-object field`);
  }
  const field = { ...raw };
  if (!field.name || typeof field.name !== 'string') {
    throw new DescriptorError(`message ${messageName} field lacks a name`);
  }
  if (!isValidFieldNumber(field.number)) {
    throw new DescriptorError(
      `field ${messageName}.${field.name} has invalid number ${field.number}`,
    );
  }
  field.label = field.label ?? (field.repeated ? 'repeated' : 'singular');
  if (!['singular', 'repeated', 'required', 'optional'].includes(field.label)) {
    throw new DescriptorError(
      `field ${messageName}.${field.name} has bad label ${field.label}`,
    );
  }
  field.repeated = field.label === 'repeated';
  field.required = field.label === 'required';
  field.jsonName = field.jsonName ?? jsonNameFor(field.name);
  field.oneof = field.oneof ?? null;
  field.proto3Optional = field.proto3Optional === true;
  field.presence = field.presence
    ?? (field.proto3Optional || field.oneof || field.type === 'message'
      || syntax === 'proto2' ? 'explicit' : 'implicit');

  if (field.map) {
    const map = typeof field.map === 'object' ? field.map : {};
    field.map = {
      keyType: map.keyType ?? 'string',
      valueType: map.valueType ?? 'string',
      valueMessage: map.valueMessage ?? null,
      valueEnum: map.valueEnum ?? null,
      valueTypeName: map.valueTypeName ?? null,
    };
    if (!MAP_KEY_TYPES.has(field.map.keyType)) {
      throw new DescriptorError(
        `map field ${messageName}.${field.name} has illegal key type `
        + field.map.keyType,
      );
    }
    field.type = 'message';
    field.repeated = true;
    field.label = 'repeated';
    field.packed = false;
    return field;
  }

  if (!field.type) {
    throw new DescriptorError(
      `field ${messageName}.${field.name} lacks a type`,
    );
  }
  if (!ALL_TYPES.includes(field.type)) {
    throw new DescriptorError(
      `field ${messageName}.${field.name} has unknown type ${field.type}`,
    );
  }
  if (field.type === 'enum' && field.enum && !field.enum.namesByNumber) {
    const normalized = normalizeEnumValues(
      field.enum.values ?? field.enum,
      field.name,
    );
    field.enum = {
      kind: 'enum',
      name: field.enum.name ?? field.typeName ?? field.name,
      values: normalized.byName,
      namesByNumber: normalized.byNumber,
    };
  }
  if (field.packed === undefined) {
    field.packed = field.repeated && isPackableType(field.type)
      && syntax !== 'proto2';
  }
  if (field.packed && !isPackableType(field.type)) {
    throw new DescriptorError(
      `field ${messageName}.${field.name} of type ${field.type} `
      + 'cannot be packed',
    );
  }
  return field;
}

export function defineMessage(name, fields = [], options = {}) {
  const syntax = options.syntax ?? 'proto3';
  const normalizedFields = fields.map(
    (field) => normalizeField(field, name, syntax),
  );
  const byNumber = new Map();
  const byName = new Map();
  const byJsonName = new Map();
  for (const field of normalizedFields) {
    if (byNumber.has(field.number)) {
      throw new DescriptorError(
        `message ${name} reuses field number ${field.number}`,
      );
    }
    if (byName.has(field.name)) {
      throw new DescriptorError(`message ${name} reuses field ${field.name}`);
    }
    byNumber.set(field.number, field);
    byName.set(field.name, field);
    byJsonName.set(field.jsonName, field);
  }
  const oneofs = new Map();
  for (const field of normalizedFields) {
    if (!field.oneof) {
      continue;
    }
    if (field.repeated) {
      throw new DescriptorError(
        `oneof field ${name}.${field.name} cannot be repeated`,
      );
    }
    if (field.map) {
      throw new DescriptorError(
        `oneof field ${name}.${field.name} cannot be a map`,
      );
    }
    if (!oneofs.has(field.oneof)) {
      oneofs.set(field.oneof, []);
    }
    oneofs.get(field.oneof).push(field);
  }
  const reservedRanges = options.reservedRanges ?? [];
  for (const field of normalizedFields) {
    for (const [start, end] of reservedRanges) {
      if (field.number >= start && field.number <= end) {
        throw new DescriptorError(
          `field ${name}.${field.name} uses reserved number ${field.number}`,
        );
      }
    }
  }
  const reservedNames = new Set(options.reservedNames ?? []);
  for (const field of normalizedFields) {
    if (reservedNames.has(field.name)) {
      throw new DescriptorError(
        `field ${name}.${field.name} uses a reserved name`,
      );
    }
  }
  const sorted = [...normalizedFields].sort((a, b) => a.number - b.number);
  return {
    kind: 'message',
    name,
    fullName: options.fullName ?? name,
    syntax,
    fields: sorted,
    fieldsByNumber: byNumber,
    fieldsByName: byName,
    fieldsByJsonName: byJsonName,
    oneofs,
    nested: options.nested ?? [],
    enums: options.enums ?? [],
    reservedRanges,
    reservedNames: [...reservedNames],
    options: options.options ?? {},
    mapEntry: options.mapEntry === true,
  };
}

export function fieldByNumber(messageDesc, number) {
  return messageDesc.fieldsByNumber.get(number) ?? null;
}

export function fieldByName(messageDesc, name) {
  return messageDesc.fieldsByName.get(name)
    ?? messageDesc.fieldsByJsonName.get(name)
    ?? null;
}

export function createMessage(messageDesc, values = {}) {
  const message = {};
  for (const field of messageDesc.fields) {
    if (field.map) {
      message[field.name] = new Map();
    } else if (field.repeated) {
      message[field.name] = [];
    } else if (field.presence === 'explicit') {
      message[field.name] = undefined;
    } else {
      message[field.name] = defaultValueForType(field.type);
    }
  }
  for (const [key, value] of Object.entries(values)) {
    const field = fieldByName(messageDesc, key);
    if (field) {
      message[field.name] = value;
    } else if (key === '$unknown') {
      message.$unknown = value;
    } else {
      throw new DescriptorError(
        `message ${messageDesc.name} has no field ${key}`,
      );
    }
  }
  return message;
}

export function defineMethod(name, options = {}) {
  if (!name || typeof name !== 'string') {
    throw new DescriptorError('method requires a name');
  }
  return {
    kind: 'method',
    name,
    input: options.input ?? null,
    output: options.output ?? null,
    inputTypeName: options.inputTypeName ?? null,
    outputTypeName: options.outputTypeName ?? null,
    clientStreaming: options.clientStreaming === true,
    serverStreaming: options.serverStreaming === true,
    idempotency: options.idempotency ?? 'unknown',
    options: options.options ?? {},
  };
}

export function methodKind(method) {
  if (method.clientStreaming && method.serverStreaming) {
    return 'bidi';
  }
  if (method.clientStreaming) {
    return 'clientStreaming';
  }
  if (method.serverStreaming) {
    return 'serverStreaming';
  }
  return 'unary';
}

export function defineService(name, methods = [], options = {}) {
  const normalized = methods.map((method) => (
    method.kind === 'method' ? method : defineMethod(method.name, method)
  ));
  const byName = new Map();
  for (const method of normalized) {
    if (byName.has(method.name)) {
      throw new DescriptorError(
        `service ${name} reuses method ${method.name}`,
      );
    }
    byName.set(method.name, method);
  }
  return {
    kind: 'service',
    name,
    fullName: options.fullName ?? name,
    package: options.package ?? '',
    methods: normalized,
    methodsByName: byName,
    options: options.options ?? {},
  };
}

export function servicePath(serviceDesc, methodName) {
  const service = serviceDesc.fullName ?? serviceDesc.name;
  return `/${service}/${methodName}`;
}

export function parseServicePath(path) {
  const match = /^\/([^/]+)\/([^/]+)$/.exec(String(path));
  if (!match) {
    return null;
  }
  const fullService = match[1];
  const dot = fullService.lastIndexOf('.');
  return {
    fullService,
    package: dot === -1 ? '' : fullService.slice(0, dot),
    service: dot === -1 ? fullService : fullService.slice(dot + 1),
    method: match[2],
  };
}

export class DescriptorPool {
  constructor() {
    this.messages = new Map();
    this.enums = new Map();
    this.services = new Map();
    this.files = [];
  }

  addMessage(desc) {
    this.messages.set(desc.fullName, desc);
    this.messages.set(desc.name, desc);
    for (const nested of desc.nested ?? []) {
      this.addMessage(nested);
    }
    for (const nestedEnum of desc.enums ?? []) {
      this.addEnum(nestedEnum);
    }
    return desc;
  }

  addEnum(desc) {
    this.enums.set(desc.fullName, desc);
    this.enums.set(desc.name, desc);
    return desc;
  }

  addService(desc) {
    this.services.set(desc.fullName, desc);
    this.services.set(desc.name, desc);
    return desc;
  }

  addFile(file) {
    this.files.push(file);
    for (const message of file.messages ?? []) {
      this.addMessage(message);
    }
    for (const enumDesc of file.enums ?? []) {
      this.addEnum(enumDesc);
    }
    for (const service of file.services ?? []) {
      this.addService(service);
    }
    return file;
  }

  findMessage(name) {
    return this.messages.get(name)
      ?? this.messages.get(String(name).replace(/^\./, ''))
      ?? null;
  }

  findEnum(name) {
    return this.enums.get(name)
      ?? this.enums.get(String(name).replace(/^\./, ''))
      ?? null;
  }

  findService(name) {
    return this.services.get(name)
      ?? this.services.get(String(name).replace(/^\./, ''))
      ?? null;
  }

  findSymbol(name) {
    return this.findMessage(name) ?? this.findEnum(name)
      ?? this.findService(name);
  }

  listServices() {
    const unique = new Set(this.services.values());
    return [...unique].map((service) => service.fullName);
  }

  listMessages() {
    const unique = new Set(this.messages.values());
    return [...unique].map((message) => message.fullName);
  }
}

export function describeField(field) {
  const described = {
    name: field.name,
    jsonName: field.jsonName,
    number: field.number,
    type: field.type,
    label: field.label,
    packed: field.packed === true,
    proto3Optional: field.proto3Optional === true,
  };
  if (field.typeName) {
    described.typeName = field.typeName;
  }
  if (field.oneof) {
    described.oneof = field.oneof;
  }
  if (field.map) {
    described.map = {
      keyType: field.map.keyType,
      valueType: field.map.valueType,
      valueTypeName: field.map.valueTypeName,
    };
  }
  return described;
}

export function describeMessage(messageDesc) {
  return {
    kind: 'message',
    name: messageDesc.name,
    fullName: messageDesc.fullName,
    syntax: messageDesc.syntax,
    fields: messageDesc.fields.map(describeField),
    oneofs: [...messageDesc.oneofs.keys()],
    nested: (messageDesc.nested ?? []).map((nested) => nested.fullName),
    enums: (messageDesc.enums ?? []).map((nested) => nested.fullName),
    reservedRanges: messageDesc.reservedRanges,
    reservedNames: messageDesc.reservedNames,
  };
}

export function describeEnum(enumDesc) {
  return {
    kind: 'enum',
    name: enumDesc.name,
    fullName: enumDesc.fullName,
    values: { ...enumDesc.values },
  };
}

export function describeService(serviceDesc) {
  return {
    kind: 'service',
    name: serviceDesc.name,
    fullName: serviceDesc.fullName,
    package: serviceDesc.package,
    methods: serviceDesc.methods.map((method) => ({
      name: method.name,
      kind: methodKind(method),
      clientStreaming: method.clientStreaming,
      serverStreaming: method.serverStreaming,
      inputTypeName: method.inputTypeName
        ?? method.input?.fullName ?? null,
      outputTypeName: method.outputTypeName
        ?? method.output?.fullName ?? null,
      path: servicePath(serviceDesc, method.name),
    })),
  };
}

export function describeSymbol(symbol) {
  if (!symbol) {
    return null;
  }
  if (symbol.kind === 'message') {
    return describeMessage(symbol);
  }
  if (symbol.kind === 'enum') {
    return describeEnum(symbol);
  }
  if (symbol.kind === 'service') {
    return describeService(symbol);
  }
  return { kind: symbol.kind ?? 'unknown', name: symbol.name };
}
