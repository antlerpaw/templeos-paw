import { compileError } from "./errors.mjs";

export const OPCODES = [
  [0, "unreachable", ""],
  [1, "nop", ""],
  [2, "block", "blocktype"],
  [3, "loop", "blocktype"],
  [4, "if", "blocktype"],
  [5, "else", ""],
  [11, "end", ""],
  [12, "br", "label"],
  [13, "br_if", "label"],
  [14, "br_table", "labels"],
  [15, "return", ""],
  [16, "call", "func"],
  [17, "call_indirect", "call_indirect"],
  [26, "drop", ""],
  [27, "select", ""],
  [28, "select_t", "selectt"],
  [32, "local.get", "local"],
  [33, "local.set", "local"],
  [34, "local.tee", "local"],
  [35, "global.get", "global"],
  [36, "global.set", "global"],
  [37, "table.get", "table"],
  [38, "table.set", "table"],
  [40, "i32.load", "memarg"],
  [41, "i64.load", "memarg"],
  [42, "f32.load", "memarg"],
  [43, "f64.load", "memarg"],
  [44, "i32.load8_s", "memarg"],
  [45, "i32.load8_u", "memarg"],
  [46, "i32.load16_s", "memarg"],
  [47, "i32.load16_u", "memarg"],
  [48, "i64.load8_s", "memarg"],
  [49, "i64.load8_u", "memarg"],
  [50, "i64.load16_s", "memarg"],
  [51, "i64.load16_u", "memarg"],
  [52, "i64.load32_s", "memarg"],
  [53, "i64.load32_u", "memarg"],
  [54, "i32.store", "memarg"],
  [55, "i64.store", "memarg"],
  [56, "f32.store", "memarg"],
  [57, "f64.store", "memarg"],
  [58, "i32.store8", "memarg"],
  [59, "i32.store16", "memarg"],
  [60, "i64.store8", "memarg"],
  [61, "i64.store16", "memarg"],
  [62, "i64.store32", "memarg"],
  [63, "memory.size", "mem"],
  [64, "memory.grow", "mem"],
  [65, "i32.const", "i32"],
  [66, "i64.const", "i64"],
  [67, "f32.const", "f32"],
  [68, "f64.const", "f64"],
  [69, "i32.eqz", ""],
  [70, "i32.eq", ""],
  [71, "i32.ne", ""],
  [72, "i32.lt_s", ""],
  [73, "i32.lt_u", ""],
  [74, "i32.gt_s", ""],
  [75, "i32.gt_u", ""],
  [76, "i32.le_s", ""],
  [77, "i32.le_u", ""],
  [78, "i32.ge_s", ""],
  [79, "i32.ge_u", ""],
  [80, "i64.eqz", ""],
  [81, "i64.eq", ""],
  [82, "i64.ne", ""],
  [83, "i64.lt_s", ""],
  [84, "i64.lt_u", ""],
  [85, "i64.gt_s", ""],
  [86, "i64.gt_u", ""],
  [87, "i64.le_s", ""],
  [88, "i64.le_u", ""],
  [89, "i64.ge_s", ""],
  [90, "i64.ge_u", ""],
  [91, "f32.eq", ""],
  [92, "f32.ne", ""],
  [93, "f32.lt", ""],
  [94, "f32.gt", ""],
  [95, "f32.le", ""],
  [96, "f32.ge", ""],
  [97, "f64.eq", ""],
  [98, "f64.ne", ""],
  [99, "f64.lt", ""],
  [100, "f64.gt", ""],
  [101, "f64.le", ""],
  [102, "f64.ge", ""],
  [103, "i32.clz", ""],
  [104, "i32.ctz", ""],
  [105, "i32.popcnt", ""],
  [106, "i32.add", ""],
  [107, "i32.sub", ""],
  [108, "i32.mul", ""],
  [109, "i32.div_s", ""],
  [110, "i32.div_u", ""],
  [111, "i32.rem_s", ""],
  [112, "i32.rem_u", ""],
  [113, "i32.and", ""],
  [114, "i32.or", ""],
  [115, "i32.xor", ""],
  [116, "i32.shl", ""],
  [117, "i32.shr_s", ""],
  [118, "i32.shr_u", ""],
  [119, "i32.rotl", ""],
  [120, "i32.rotr", ""],
  [121, "i64.clz", ""],
  [122, "i64.ctz", ""],
  [123, "i64.popcnt", ""],
  [124, "i64.add", ""],
  [125, "i64.sub", ""],
  [126, "i64.mul", ""],
  [127, "i64.div_s", ""],
  [128, "i64.div_u", ""],
  [129, "i64.rem_s", ""],
  [130, "i64.rem_u", ""],
  [131, "i64.and", ""],
  [132, "i64.or", ""],
  [133, "i64.xor", ""],
  [134, "i64.shl", ""],
  [135, "i64.shr_s", ""],
  [136, "i64.shr_u", ""],
  [137, "i64.rotl", ""],
  [138, "i64.rotr", ""],
  [139, "f32.abs", ""],
  [140, "f32.neg", ""],
  [141, "f32.ceil", ""],
  [142, "f32.floor", ""],
  [143, "f32.trunc", ""],
  [144, "f32.nearest", ""],
  [145, "f32.sqrt", ""],
  [146, "f32.add", ""],
  [147, "f32.sub", ""],
  [148, "f32.mul", ""],
  [149, "f32.div", ""],
  [150, "f32.min", ""],
  [151, "f32.max", ""],
  [152, "f32.copysign", ""],
  [153, "f64.abs", ""],
  [154, "f64.neg", ""],
  [155, "f64.ceil", ""],
  [156, "f64.floor", ""],
  [157, "f64.trunc", ""],
  [158, "f64.nearest", ""],
  [159, "f64.sqrt", ""],
  [160, "f64.add", ""],
  [161, "f64.sub", ""],
  [162, "f64.mul", ""],
  [163, "f64.div", ""],
  [164, "f64.min", ""],
  [165, "f64.max", ""],
  [166, "f64.copysign", ""],
  [167, "i32.wrap_i64", ""],
  [168, "i32.trunc_f32_s", ""],
  [169, "i32.trunc_f32_u", ""],
  [170, "i32.trunc_f64_s", ""],
  [171, "i32.trunc_f64_u", ""],
  [172, "i64.extend_i32_s", ""],
  [173, "i64.extend_i32_u", ""],
  [174, "i64.trunc_f32_s", ""],
  [175, "i64.trunc_f32_u", ""],
  [176, "i64.trunc_f64_s", ""],
  [177, "i64.trunc_f64_u", ""],
  [178, "f32.convert_i32_s", ""],
  [179, "f32.convert_i32_u", ""],
  [180, "f32.convert_i64_s", ""],
  [181, "f32.convert_i64_u", ""],
  [182, "f32.demote_f64", ""],
  [183, "f64.convert_i32_s", ""],
  [184, "f64.convert_i32_u", ""],
  [185, "f64.convert_i64_s", ""],
  [186, "f64.convert_i64_u", ""],
  [187, "f64.promote_f32", ""],
  [188, "i32.reinterpret_f32", ""],
  [189, "i64.reinterpret_f64", ""],
  [190, "f32.reinterpret_i32", ""],
  [191, "f64.reinterpret_i64", ""],
  [192, "i32.extend8_s", ""],
  [193, "i32.extend16_s", ""],
  [194, "i64.extend8_s", ""],
  [195, "i64.extend16_s", ""],
  [196, "i64.extend32_s", ""],
  [208, "ref.null", "heaptype"],
  [209, "ref.is_null", ""],
  [210, "ref.func", "func"],
];
export const FC_OPCODES = [
  [0, "i32.trunc_sat_f32_s", ""],
  [1, "i32.trunc_sat_f32_u", ""],
  [2, "i32.trunc_sat_f64_s", ""],
  [3, "i32.trunc_sat_f64_u", ""],
  [4, "i64.trunc_sat_f32_s", ""],
  [5, "i64.trunc_sat_f32_u", ""],
  [6, "i64.trunc_sat_f64_s", ""],
  [7, "i64.trunc_sat_f64_u", ""],
  [8, "memory.init", "data_mem"],
  [9, "data.drop", "data"],
  [10, "memory.copy", "mem_mem"],
  [11, "memory.fill", "mem"],
  [12, "table.init", "elem_table"],
  [13, "elem.drop", "elem"],
  [14, "table.copy", "table_table"],
  [15, "table.grow", "table"],
  [16, "table.size", "table"],
  [17, "table.fill", "table"],
];

export const OPCODE_BY_CODE = new Map(
  OPCODES.map(([code, name, format]) => [code, { code, name, format, prefix: 0 }]),
);
export const OPCODE_BY_NAME = new Map(
  OPCODES.map(([code, name, format]) => [name, { code, name, format, prefix: 0 }]),
);
export const FC_BY_CODE = new Map(
  FC_OPCODES.map(([code, name, format]) => [code, { code, name, format, prefix: 0xfc }]),
);
export const FC_BY_NAME = new Map(
  FC_OPCODES.map(([code, name, format]) => [name, { code, name, format, prefix: 0xfc }]),
);
export function lookupOpcode(code) {
  const entry = OPCODE_BY_CODE.get(code);
  if (entry === undefined) {
    compileError(`unknown opcode 0x${code.toString(16)}`);
  }
  return entry;
}
export function lookupFcOpcode(code) {
  const entry = FC_BY_CODE.get(code);
  if (entry === undefined) {
    compileError(`unknown 0xfc opcode ${code}`);
  }
  return entry;
}
export function lookupByName(name) {
  return OPCODE_BY_NAME.get(name) ?? FC_BY_NAME.get(name) ?? null;
}
export const LOAD_INFO = new Map([
  ["i32.load", { result: "i32", bytes: 4, signed: true }],
  ["i64.load", { result: "i64", bytes: 8, signed: true }],
  ["f32.load", { result: "f32", bytes: 4, signed: false }],
  ["f64.load", { result: "f64", bytes: 8, signed: false }],
  ["i32.load8_s", { result: "i32", bytes: 1, signed: true }],
  ["i32.load8_u", { result: "i32", bytes: 1, signed: false }],
  ["i32.load16_s", { result: "i32", bytes: 2, signed: true }],
  ["i32.load16_u", { result: "i32", bytes: 2, signed: false }],
  ["i64.load8_s", { result: "i64", bytes: 1, signed: true }],
  ["i64.load8_u", { result: "i64", bytes: 1, signed: false }],
  ["i64.load16_s", { result: "i64", bytes: 2, signed: true }],
  ["i64.load16_u", { result: "i64", bytes: 2, signed: false }],
  ["i64.load32_s", { result: "i64", bytes: 4, signed: true }],
  ["i64.load32_u", { result: "i64", bytes: 4, signed: false }],
]);
export const STORE_INFO = new Map([
  ["i32.store", { value: "i32", bytes: 4 }],
  ["i64.store", { value: "i64", bytes: 8 }],
  ["f32.store", { value: "f32", bytes: 4 }],
  ["f64.store", { value: "f64", bytes: 8 }],
  ["i32.store8", { value: "i32", bytes: 1 }],
  ["i32.store16", { value: "i32", bytes: 2 }],
  ["i64.store8", { value: "i64", bytes: 1 }],
  ["i64.store16", { value: "i64", bytes: 2 }],
  ["i64.store32", { value: "i64", bytes: 4 }],
]);
export function isLoad(name) {
  return LOAD_INFO.has(name);
}
export function isStore(name) {
  return STORE_INFO.has(name);
}
export function naturalAlignLog2(name) {
  const info = LOAD_INFO.get(name) ?? STORE_INFO.get(name);
  if (info === undefined) {
    return 0;
  }
  return Math.log2(info.bytes);
}
const COMPARISONS = new Set([
  "eq", "ne", "lt_s", "lt_u", "gt_s", "gt_u", "le_s", "le_u", "ge_s", "ge_u",
  "lt", "gt", "le", "ge",
]);
const UNARY_INT = new Set(["clz", "ctz", "popcnt"]);
const BINARY_INT = new Set([
  "add", "sub", "mul", "div_s", "div_u", "rem_s", "rem_u", "and", "or", "xor",
  "shl", "shr_s", "shr_u", "rotl", "rotr",
]);
const UNARY_FLOAT = new Set(["abs", "neg", "ceil", "floor", "trunc", "nearest", "sqrt"]);
const BINARY_FLOAT = new Set(["add", "sub", "mul", "div", "min", "max", "copysign"]);
export function numericSignature(name) {
  const dot = name.indexOf(".");
  if (dot < 0) {
    return null;
  }
  const head = name.slice(0, dot);
  const tail = name.slice(dot + 1);
  if (tail === "eqz" && (head === "i32" || head === "i64")) {
    return { params: [head], results: ["i32"] };
  }
  if (COMPARISONS.has(tail) && ["i32", "i64", "f32", "f64"].includes(head)) {
    return { params: [head, head], results: ["i32"] };
  }
  if ((head === "i32" || head === "i64") && UNARY_INT.has(tail)) {
    return { params: [head], results: [head] };
  }
  if ((head === "i32" || head === "i64") && BINARY_INT.has(tail)) {
    return { params: [head, head], results: [head] };
  }
  if ((head === "f32" || head === "f64") && UNARY_FLOAT.has(tail)) {
    return { params: [head], results: [head] };
  }
  if ((head === "f32" || head === "f64") && BINARY_FLOAT.has(tail)) {
    return { params: [head, head], results: [head] };
  }
  return conversionSignature(name);
}
export function conversionSignature(name) {
  switch (name) {
    case "i32.wrap_i64":
      return { params: ["i64"], results: ["i32"] };
    case "i32.trunc_f32_s":
    case "i32.trunc_f32_u":
    case "i32.trunc_sat_f32_s":
    case "i32.trunc_sat_f32_u":
      return { params: ["f32"], results: ["i32"] };
    case "i32.trunc_f64_s":
    case "i32.trunc_f64_u":
    case "i32.trunc_sat_f64_s":
    case "i32.trunc_sat_f64_u":
      return { params: ["f64"], results: ["i32"] };
    case "i64.extend_i32_s":
    case "i64.extend_i32_u":
      return { params: ["i32"], results: ["i64"] };
    case "i64.trunc_f32_s":
    case "i64.trunc_f32_u":
    case "i64.trunc_sat_f32_s":
    case "i64.trunc_sat_f32_u":
      return { params: ["f32"], results: ["i64"] };
    case "i64.trunc_f64_s":
    case "i64.trunc_f64_u":
    case "i64.trunc_sat_f64_s":
    case "i64.trunc_sat_f64_u":
      return { params: ["f64"], results: ["i64"] };
    case "f32.convert_i32_s":
    case "f32.convert_i32_u":
      return { params: ["i32"], results: ["f32"] };
    case "f32.convert_i64_s":
    case "f32.convert_i64_u":
      return { params: ["i64"], results: ["f32"] };
    case "f32.demote_f64":
      return { params: ["f64"], results: ["f32"] };
    case "f64.convert_i32_s":
    case "f64.convert_i32_u":
      return { params: ["i32"], results: ["f64"] };
    case "f64.convert_i64_s":
    case "f64.convert_i64_u":
      return { params: ["i64"], results: ["f64"] };
    case "f64.promote_f32":
      return { params: ["f32"], results: ["f64"] };
    case "i32.reinterpret_f32":
      return { params: ["f32"], results: ["i32"] };
    case "i64.reinterpret_f64":
      return { params: ["f64"], results: ["i64"] };
    case "f32.reinterpret_i32":
      return { params: ["i32"], results: ["f32"] };
    case "f64.reinterpret_i64":
      return { params: ["i64"], results: ["f64"] };
    case "i32.extend8_s":
    case "i32.extend16_s":
      return { params: ["i32"], results: ["i32"] };
    case "i64.extend8_s":
    case "i64.extend16_s":
    case "i64.extend32_s":
      return { params: ["i64"], results: ["i64"] };
    default:
      return null;
  }
}

