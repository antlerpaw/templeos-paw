import { compileError } from "./errors.mjs";

export const VALTYPE_BYTES = new Map([
  [0x7f, "i32"],
  [0x7e, "i64"],
  [0x7d, "f32"],
  [0x7c, "f64"],
  [0x7b, "v128"],
  [0x70, "funcref"],
  [0x6f, "externref"],
]);
export const VALTYPE_TO_BYTE = new Map(
  [...VALTYPE_BYTES.entries()].map(([byte, name]) => [name, byte]),
);
export const NUMERIC_TYPES = new Set(["i32", "i64", "f32", "f64", "v128"]);
export const REFERENCE_TYPES = new Set(["funcref", "externref"]);
export const VALUE_TYPES = new Set([...NUMERIC_TYPES, ...REFERENCE_TYPES]);

export function isValueType(type) {
  return VALUE_TYPES.has(type);
}
export function isNumericType(type) {
  return NUMERIC_TYPES.has(type);
}
export function isReferenceType(type) {
  return REFERENCE_TYPES.has(type);
}
export function isIntegerType(type) {
  return type === "i32" || type === "i64";
}
export function isFloatType(type) {
  return type === "f32" || type === "f64";
}
export function valTypeFromByte(byte) {
  const type = VALTYPE_BYTES.get(byte);
  if (type === undefined) {
    compileError(`invalid value type 0x${byte.toString(16)}`);
  }
  return type;
}
export function byteFromValType(type) {
  const byte = VALTYPE_TO_BYTE.get(type);
  if (byte === undefined) {
    compileError(`unknown value type ${type}`);
  }
  return byte;
}
export function readValType(reader) {
  return valTypeFromByte(reader.byte());
}
export function readRefType(reader) {
  const type = readValType(reader);
  if (!isReferenceType(type)) {
    compileError(`expected reference type, got ${type}`);
  }
  return type;
}
export function readHeapType(reader) {
  const byte = reader.byte();
  if (byte === 0x70) {
    return "funcref";
  }
  if (byte === 0x6f) {
    return "externref";
  }
  compileError(`invalid heap type 0x${byte.toString(16)}`);
}
export function heapTypeByte(type) {
  if (type === "funcref") {
    return 0x70;
  }
  if (type === "externref") {
    return 0x6f;
  }
  compileError(`invalid heap type ${type}`);
}
export function defaultValue(type) {
  switch (type) {
    case "i32":
      return 0;
    case "i64":
      return 0n;
    case "f32":
      return 0;
    case "f64":
      return 0;
    case "funcref":
      return null;
    case "externref":
      return null;
    case "v128":
      return 0n;
    default:
      compileError(`no default for ${type}`);
  }
}
export function funcType(params, results) {
  return { params: [...params], results: [...results] };
}
export function funcTypesEqual(a, b) {
  if (a.params.length !== b.params.length) {
    return false;
  }
  if (a.results.length !== b.results.length) {
    return false;
  }
  for (let i = 0; i < a.params.length; i += 1) {
    if (a.params[i] !== b.params[i]) {
      return false;
    }
  }
  for (let i = 0; i < a.results.length; i += 1) {
    if (a.results[i] !== b.results[i]) {
      return false;
    }
  }
  return true;
}
export function typeListsEqual(a, b) {
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) {
      return false;
    }
  }
  return true;
}
export function formatFuncType(type) {
  const params = type.params.join(" ");
  const results = type.results.join(" ");
  return `(${params}) -> (${results})`;
}
export function limitsMatch(actual, expected) {
  if (actual.min < expected.min) {
    return false;
  }
  if (expected.max !== null && expected.max !== undefined) {
    if (actual.max === null || actual.max === undefined) {
      return false;
    }
    if (actual.max > expected.max) {
      return false;
    }
  }
  return true;
}
export function validateLimits(limits, hardMax, what) {
  if (limits.min < 0 || limits.min > hardMax) {
    compileError(`${what} minimum out of range`);
  }
  if (limits.max !== null && limits.max !== undefined) {
    if (limits.max < limits.min || limits.max > hardMax) {
      compileError(`${what} maximum out of range`);
    }
  }
}
export function readLimits(reader, allow64) {
  const flags = reader.u32();
  if (flags > 0x05) {
    compileError(`invalid limits flags ${flags}`);
  }
  const hasMax = (flags & 0x01) !== 0;
  const shared = (flags & 0x02) !== 0;
  const is64 = (flags & 0x04) !== 0;
  if (is64 && !allow64) {
    compileError("64-bit limits not allowed here");
  }
  if (shared && !hasMax) {
    compileError("shared limits require a maximum");
  }
  const min = is64 ? reader.u64() : BigInt(reader.u32());
  const max = hasMax ? (is64 ? reader.u64() : BigInt(reader.u32())) : null;
  return { flags, hasMax, shared, is64, min, max };
}
export function writeLimits(writer, limits) {
  const hasMax = limits.max !== null && limits.max !== undefined;
  const flags = (hasMax ? 1 : 0) | (limits.shared ? 2 : 0) | (limits.is64 ? 4 : 0);
  writer.u32(flags);
  if (limits.is64) {
    writer.u64(BigInt(limits.min));
    if (hasMax) {
      writer.u64(BigInt(limits.max));
    }
  } else {
    writer.u32(Number(limits.min));
    if (hasMax) {
      writer.u32(Number(limits.max));
    }
  }
  return writer;
}
export function normalizeLimits(limits, is64 = false) {
  return {
    flags: 0,
    hasMax: limits.max !== null && limits.max !== undefined,
    shared: Boolean(limits.shared),
    is64: Boolean(limits.is64 ?? is64),
    min: BigInt(limits.min),
    max:
      limits.max === null || limits.max === undefined ? null : BigInt(limits.max),
  };
}
export function blockTypeInfo(blockType, moduleTypes) {
  if (blockType === -64) {
    return { params: [], results: [] };
  }
  if (blockType < 0) {
    const byte = blockType & 0x7f;
    const type = VALTYPE_BYTES.get(byte);
    if (type === undefined) {
      compileError(`invalid block result type ${blockType}`);
    }
    return { params: [], results: [type] };
  }
  const func = moduleTypes[blockType];
  if (func === undefined) {
    compileError(`unknown block type index ${blockType}`);
  }
  return { params: [...func.params], results: [...func.results] };
}
export function encodeBlockType(writer, blockType) {
  if (blockType === null || blockType === undefined || blockType === "empty") {
    writer.byte(0x40);
    return writer;
  }
  if (typeof blockType === "string") {
    writer.byte(byteFromValType(blockType));
    return writer;
  }
  writer.s33(blockType);
  return writer;
}
