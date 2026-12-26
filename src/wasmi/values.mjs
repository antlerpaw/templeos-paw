import {
  badConversionTrap,
  divideByZeroTrap,
  integerOverflowTrap,
} from "./errors.mjs";

export const I32_MIN = -2147483648;
export const I32_MAX = 2147483647;
export const U32_MAX = 4294967295;
export const I64_MIN = -(2n ** 63n);
export const I64_MAX = 2n ** 63n - 1n;
export const U64_MAX = 2n ** 64n - 1n;

export function toI32(value) {
  return value | 0;
}
export function toU32(value) {
  return value >>> 0;
}
export function toI64(value) {
  return BigInt.asIntN(64, BigInt(value));
}
export function toU64(value) {
  return BigInt.asUintN(64, BigInt(value));
}
export function toF32(value) {
  return Math.fround(value);
}
export function coerceValue(type, value) {
  switch (type) {
    case "i32":
      return typeof value === "bigint" ? Number(BigInt.asIntN(32, value)) : value | 0;
    case "i64":
      return BigInt.asIntN(64, typeof value === "bigint" ? value : BigInt(Math.trunc(value)));
    case "f32":
      return Math.fround(Number(value));
    case "f64":
      return Number(value);
    case "funcref":
    case "externref":
      return value ?? null;
    default:
      return value;
  }
}
export function clz32(value) {
  return Math.clz32(value | 0);
}
export function ctz32(value) {
  let x = value >>> 0;
  if (x === 0) {
    return 32;
  }
  let count = 0;
  while ((x & 1) === 0) {
    x >>>= 1;
    count += 1;
  }
  return count;
}
export function popcnt32(value) {
  let x = value >>> 0;
  let count = 0;
  while (x !== 0) {
    x &= x - 1;
    count += 1;
  }
  return count;
}
export function clz64(value) {
  const x = toU64(value);
  if (x === 0n) {
    return 64n;
  }
  let count = 0n;
  for (let bit = 63n; bit >= 0n; bit -= 1n) {
    if (((x >> bit) & 1n) === 1n) {
      break;
    }
    count += 1n;
  }
  return count;
}
export function ctz64(value) {
  const x = toU64(value);
  if (x === 0n) {
    return 64n;
  }
  let count = 0n;
  while (((x >> count) & 1n) === 0n) {
    count += 1n;
  }
  return count;
}
export function popcnt64(value) {
  let x = toU64(value);
  let count = 0n;
  while (x !== 0n) {
    x &= x - 1n;
    count += 1n;
  }
  return count;
}
export function rotl32(value, shift) {
  const s = shift & 31;
  const x = value >>> 0;
  if (s === 0) {
    return x | 0;
  }
  return ((x << s) | (x >>> (32 - s))) | 0;
}
export function rotr32(value, shift) {
  const s = shift & 31;
  const x = value >>> 0;
  if (s === 0) {
    return x | 0;
  }
  return ((x >>> s) | (x << (32 - s))) | 0;
}
export function rotl64(value, shift) {
  const s = toU64(shift) & 63n;
  const x = toU64(value);
  if (s === 0n) {
    return toI64(x);
  }
  return toI64((x << s) | (x >> (64n - s)));
}
export function rotr64(value, shift) {
  const s = toU64(shift) & 63n;
  const x = toU64(value);
  if (s === 0n) {
    return toI64(x);
  }
  return toI64((x >> s) | (x << (64n - s)));
}
export function divS32(a, b) {
  if (b === 0) {
    divideByZeroTrap();
  }
  if (a === I32_MIN && b === -1) {
    integerOverflowTrap();
  }
  return Math.trunc(a / b) | 0;
}
export function divU32(a, b) {
  if ((b >>> 0) === 0) {
    divideByZeroTrap();
  }
  return Math.floor((a >>> 0) / (b >>> 0)) | 0;
}
export function remS32(a, b) {
  if (b === 0) {
    divideByZeroTrap();
  }
  if (a === I32_MIN && b === -1) {
    return 0;
  }
  return (a % b) | 0;
}
export function remU32(a, b) {
  if ((b >>> 0) === 0) {
    divideByZeroTrap();
  }
  return ((a >>> 0) % (b >>> 0)) | 0;
}
export function divS64(a, b) {
  if (b === 0n) {
    divideByZeroTrap();
  }
  if (a === I64_MIN && b === -1n) {
    integerOverflowTrap();
  }
  return toI64(a / b);
}
export function divU64(a, b) {
  const divisor = toU64(b);
  if (divisor === 0n) {
    divideByZeroTrap();
  }
  return toI64(toU64(a) / divisor);
}
export function remS64(a, b) {
  if (b === 0n) {
    divideByZeroTrap();
  }
  return toI64(a % b);
}
export function remU64(a, b) {
  const divisor = toU64(b);
  if (divisor === 0n) {
    divideByZeroTrap();
  }
  return toI64(toU64(a) % divisor);
}
export function floatMin(a, b) {
  if (Number.isNaN(a) || Number.isNaN(b)) {
    return NaN;
  }
  if (a === b) {
    return 1 / a === -Infinity || 1 / b === -Infinity ? -0 : a;
  }
  return Math.min(a, b);
}
export function floatMax(a, b) {
  if (Number.isNaN(a) || Number.isNaN(b)) {
    return NaN;
  }
  if (a === b) {
    return 1 / a === Infinity || 1 / b === Infinity ? 0 : a;
  }
  return Math.max(a, b);
}
export function copysign(a, b) {
  const magnitude = Math.abs(a);
  const negative = b < 0 || Object.is(b, -0);
  return negative ? -magnitude : magnitude;
}
export function nearestEven(value) {
  if (!Number.isFinite(value) || value === 0) {
    return value;
  }
  const floor = Math.floor(value);
  const diff = value - floor;
  if (diff < 0.5) {
    return floor === 0 && value < 0 ? -0 : floor;
  }
  if (diff > 0.5) {
    return floor + 1;
  }
  if (floor % 2 === 0) {
    return floor === 0 && value < 0 ? -0 : floor;
  }
  return floor + 1;
}
export function truncToI32(value, signed) {
  if (Number.isNaN(value)) {
    badConversionTrap();
  }
  const truncated = Math.trunc(value);
  if (signed) {
    if (truncated <= -2147483649 || truncated >= 2147483648) {
      badConversionTrap();
    }
    return truncated | 0;
  }
  if (truncated <= -1 || truncated >= 4294967296) {
    badConversionTrap();
  }
  return truncated >>> 0 === 0 && truncated !== 0 ? -0 | 0 : truncated | 0;
}
export function truncToI64(value, signed) {
  if (Number.isNaN(value)) {
    badConversionTrap();
  }
  const truncated = Math.trunc(value);
  if (signed) {
    if (truncated <= -9223372036854775809 || truncated >= 9223372036854775808) {
      badConversionTrap();
    }
  } else if (truncated <= -1 || truncated >= 18446744073709551616) {
    badConversionTrap();
  }
  return toI64(BigInt(truncated));
}
export function truncSatToI32(value, signed) {
  if (Number.isNaN(value)) {
    return 0;
  }
  const truncated = Math.trunc(value);
  if (signed) {
    if (truncated <= I32_MIN) {
      return I32_MIN;
    }
    if (truncated >= I32_MAX) {
      return I32_MAX;
    }
    return truncated | 0;
  }
  if (truncated <= 0) {
    return 0;
  }
  if (truncated >= U32_MAX) {
    return -1;
  }
  return truncated | 0;
}
export function truncSatToI64(value, signed) {
  if (Number.isNaN(value)) {
    return 0n;
  }
  const truncated = Math.trunc(value);
  if (signed) {
    if (truncated <= -9223372036854775808) {
      return I64_MIN;
    }
    if (truncated >= 9223372036854775807) {
      return I64_MAX;
    }
    return BigInt(truncated);
  }
  if (truncated <= 0) {
    return 0n;
  }
  if (truncated >= 18446744073709551615) {
    return -1n;
  }
  return toI64(BigInt(truncated));
}
export function signExtend(value, bits) {
  const shift = 32 - bits;
  return (value << shift) >> shift;
}
export function signExtend64(value, bits) {
  const width = BigInt(bits);
  const masked = toU64(value) & ((1n << width) - 1n);
  const signBit = 1n << (width - 1n);
  if ((masked & signBit) !== 0n) {
    return masked - (1n << width);
  }
  return masked;
}
const scratch = new DataView(new ArrayBuffer(8));
export function reinterpretF32AsI32(value) {
  scratch.setFloat32(0, value, true);
  return scratch.getInt32(0, true);
}
export function reinterpretI32AsF32(value) {
  scratch.setInt32(0, value | 0, true);
  return scratch.getFloat32(0, true);
}
export function reinterpretF64AsI64(value) {
  scratch.setFloat64(0, value, true);
  return scratch.getBigInt64(0, true);
}
export function reinterpretI64AsF64(value) {
  scratch.setBigInt64(0, toI64(value), true);
  return scratch.getFloat64(0, true);
}
export function compareI32(name, a, b) {
  switch (name) {
    case "eq":
      return a === b ? 1 : 0;
    case "ne":
      return a !== b ? 1 : 0;
    case "lt_s":
      return a < b ? 1 : 0;
    case "lt_u":
      return (a >>> 0) < (b >>> 0) ? 1 : 0;
    case "gt_s":
      return a > b ? 1 : 0;
    case "gt_u":
      return (a >>> 0) > (b >>> 0) ? 1 : 0;
    case "le_s":
      return a <= b ? 1 : 0;
    case "le_u":
      return (a >>> 0) <= (b >>> 0) ? 1 : 0;
    case "ge_s":
      return a >= b ? 1 : 0;
    case "ge_u":
      return (a >>> 0) >= (b >>> 0) ? 1 : 0;
    default:
      return 0;
  }
}
export function compareI64(name, a, b) {
  switch (name) {
    case "eq":
      return a === b ? 1 : 0;
    case "ne":
      return a !== b ? 1 : 0;
    case "lt_s":
      return a < b ? 1 : 0;
    case "lt_u":
      return toU64(a) < toU64(b) ? 1 : 0;
    case "gt_s":
      return a > b ? 1 : 0;
    case "gt_u":
      return toU64(a) > toU64(b) ? 1 : 0;
    case "le_s":
      return a <= b ? 1 : 0;
    case "le_u":
      return toU64(a) <= toU64(b) ? 1 : 0;
    case "ge_s":
      return a >= b ? 1 : 0;
    case "ge_u":
      return toU64(a) >= toU64(b) ? 1 : 0;
    default:
      return 0;
  }
}
export function compareFloat(name, a, b) {
  switch (name) {
    case "eq":
      return a === b ? 1 : 0;
    case "ne":
      return a !== b ? 1 : 0;
    case "lt":
      return a < b ? 1 : 0;
    case "gt":
      return a > b ? 1 : 0;
    case "le":
      return a <= b ? 1 : 0;
    case "ge":
      return a >= b ? 1 : 0;
    default:
      return 0;
  }
}
