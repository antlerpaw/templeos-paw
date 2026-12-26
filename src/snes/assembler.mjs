import { findOpcode, operandSize, disassemble } from "./opcodes.mjs";
import { parseNumber } from "./util.mjs";
export { disassemble };
const DIRECTIVES = new Set([".org", ".db", ".byte", ".dw", ".word", ".dl", ".text", ".fill", ".bank"]);
export function stripComment(line) {
  let inString = false;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '"') inString = !inString;
    if (!inString && line[i] === ";") return line.slice(0, i);
    if (!inString && line[i] === "/" && line[i + 1] === "/") return line.slice(0, i);
  }
  return line;
}
export function splitOperands(text) {
  const parts = [];
  let current = "";
  let depth = 0;
  let inString = false;
  for (const ch of text) {
    if (ch === '"') inString = !inString;
    if (!inString && (ch === "(" || ch === "[")) depth++;
    if (!inString && (ch === ")" || ch === "]")) depth--;
    if (!inString && depth === 0 && ch === ",") {
      parts.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  if (current.trim() !== "") parts.push(current.trim());
  return parts;
}
function evaluateExpression(text, labels, pc) {
  const trimmed = String(text).trim();
  if (trimmed === "*") return pc;
  const binary = trimmed.match(/^(.+?)\s*([+-])\s*(.+)$/);
  if (binary && !trimmed.startsWith("$") && !/^\$[0-9a-fA-F]+$/.test(trimmed)) {
    const left = evaluateExpression(binary[1], labels, pc);
    const right = evaluateExpression(binary[3], labels, pc);
    return binary[2] === "+" ? left + right : left - right;
  }
  if (Object.prototype.hasOwnProperty.call(labels, trimmed)) return labels[trimmed];
  return parseNumber(trimmed, labels);
}
function isLabelReference(text, labels) {
  return Object.prototype.hasOwnProperty.call(labels, String(text).trim());
}
export function inferMode(mnemonic, operandText, labels, flags) {
  const text = operandText.trim();
  const upper = text.toUpperCase();
  if (text === "") return "imp";
  if (upper === "A") return "acc";
  if (mnemonic === "MVN" || mnemonic === "MVP") return "block";
  if (mnemonic === "PEA") return "imm16";
  if (mnemonic === "PEI") return "dp";
  if (mnemonic === "PER" || mnemonic === "BRL") return "relLong";
  if (["BPL", "BMI", "BVC", "BVS", "BCC", "BCS", "BNE", "BEQ", "BRA"].includes(mnemonic)) return "rel";
  if (text.startsWith("#")) {
    if (["REP", "SEP", "BRK", "COP", "WDM"].includes(mnemonic)) return "imm8";
    if (["LDX", "LDY", "CPX", "CPY"].includes(mnemonic)) return "immX";
    return "immM";
  }
  if (/^\(\s*.+\s*,\s*X\s*\)$/i.test(text)) {
    const inner = text.slice(1, text.lastIndexOf(",")).trim();
    const value = safeEvaluate(inner, labels);
    if (mnemonic === "JMP" || mnemonic === "JSR") return "absIndX";
    return value !== null && value <= 0xff && !isLabelReference(inner, labels) ? "dpIndX" : "dpIndX";
  }
  if (/^\(\s*.+\s*\)\s*,\s*Y$/i.test(text)) {
    const inner = text.slice(1, text.indexOf(")")).trim();
    if (/,\s*S$/i.test(inner)) return "srIndY";
    return "dpIndY";
  }
  if (/^\[\s*.+\s*\]\s*,\s*Y$/i.test(text)) return "dpIndLongY";
  if (/^\[\s*.+\s*\]$/.test(text)) {
    if (mnemonic === "JMP") return "longInd";
    return "dpIndLong";
  }
  if (/^\(\s*.+\s*\)$/.test(text)) {
    const inner = text.slice(1, -1).trim();
    const value = safeEvaluate(inner, labels);
    if (mnemonic === "JMP") return "absInd";
    return value !== null && value > 0xff ? "absInd" : "dpInd";
  }
  if (/,\s*X$/i.test(text)) {
    const inner = text.replace(/,\s*X$/i, "").trim();
    const value = safeEvaluate(inner, labels);
    if (value !== null && value > 0xffff) return "longx";
    if (value !== null && value <= 0xff && !isLabelReference(inner, labels) && findOpcode(mnemonic, "dpx")) return "dpx";
    return "absx";
  }
  if (/,\s*Y$/i.test(text)) {
    const inner = text.replace(/,\s*Y$/i, "").trim();
    const value = safeEvaluate(inner, labels);
    if (value !== null && value <= 0xff && !isLabelReference(inner, labels) && findOpcode(mnemonic, "dpy")) return "dpy";
    if (value !== null && value <= 0xff && !isLabelReference(inner, labels) && findOpcode(mnemonic, "dpx") && mnemonic === "LDY") return "dpx";
    return "absy";
  }
  if (/,\s*S$/i.test(text)) return "sr";
  const value = safeEvaluate(text, labels);
  if (mnemonic === "JSL" || (mnemonic === "JMP" && value !== null && value > 0xffff)) return "long";
  if (value !== null && value > 0xffff && findOpcode(mnemonic, "long")) return "long";
  if (value !== null && value <= 0xff && !isLabelReference(text, labels) && findOpcode(mnemonic, "dp")) return "dp";
  if (findOpcode(mnemonic, "abs")) return "abs";
  if (findOpcode(mnemonic, "dp")) return "dp";
  if (findOpcode(mnemonic, "long")) return "long";
  return "abs";
}
function safeEvaluate(text, labels) {
  try {
    return evaluateExpression(text, labels, 0);
  } catch {
    return null;
  }
}
function extractOperandValue(mode, operandText, labels, pc) {
  const text = operandText.trim();
  switch (mode) {
    case "imp":
    case "acc":
      return 0;
    case "imm8":
    case "immM":
    case "immX":
    case "imm16":
      return evaluateExpression(text.replace(/^#/, ""), labels, pc);
    case "dp":
    case "dpx":
    case "dpy":
    case "sr":
      return evaluateExpression(text.replace(/,\s*[XYS]$/i, ""), labels, pc);
    case "dpInd":
    case "absInd":
      return evaluateExpression(text.slice(1, -1), labels, pc);
    case "dpIndX":
    case "absIndX":
      return evaluateExpression(text.slice(1, text.lastIndexOf(",")), labels, pc);
    case "dpIndY":
      return evaluateExpression(text.slice(1, text.indexOf(")")), labels, pc);
    case "srIndY": {
      const inner = text.slice(1, text.indexOf(")")).replace(/,\s*S$/i, "");
      return evaluateExpression(inner, labels, pc);
    }
    case "dpIndLong":
    case "longInd":
      return evaluateExpression(text.slice(1, -1), labels, pc);
    case "dpIndLongY":
      return evaluateExpression(text.slice(1, text.indexOf("]")), labels, pc);
    case "abs":
    case "long":
      return evaluateExpression(text, labels, pc);
    case "absx":
    case "absy":
    case "longx":
      return evaluateExpression(text.replace(/,\s*[XY]$/i, ""), labels, pc);
    case "rel":
    case "relLong":
      return evaluateExpression(text, labels, pc);
    case "block": {
      const parts = splitOperands(text);
      if (parts.length !== 2) throw new Error("block move needs dest,src banks");
      const dest = evaluateExpression(parts[0], labels, pc);
      const src = evaluateExpression(parts[1], labels, pc);
      return (src << 8) | dest;
    }
    default:
      return evaluateExpression(text, labels, pc);
  }
}
function encodeOperand(mode, value, pc, instructionSize) {
  switch (mode) {
    case "imp":
    case "acc":
      return [];
    case "imm8":
    case "dp":
    case "dpx":
    case "dpy":
    case "dpInd":
    case "dpIndX":
    case "dpIndY":
    case "dpIndLong":
    case "dpIndLongY":
    case "sr":
    case "srIndY":
      return [value & 0xff];
    case "immM":
    case "immX":
    case "imm16":
    case "abs":
    case "absx":
    case "absy":
    case "absInd":
    case "absIndX":
    case "longInd":
      return instructionSize === 2 ? [value & 0xff] : [value & 0xff, (value >> 8) & 0xff];
    case "long":
    case "longx":
      return [value & 0xff, (value >> 8) & 0xff, (value >> 16) & 0xff];
    case "rel": {
      const offset = value - (pc + instructionSize);
      if (offset < -128 || offset > 127) throw new Error(`branch target out of range at $${pc.toString(16)}`);
      return [offset & 0xff];
    }
    case "relLong": {
      const offset = value - (pc + instructionSize);
      if (offset < -32768 || offset > 32767) throw new Error("long branch target out of range");
      return [offset & 0xff, (offset >> 8) & 0xff];
    }
    case "block":
      return [value & 0xff, (value >> 8) & 0xff];
    default:
      return [value & 0xff];
  }
}
function parseLine(rawLine) {
  const withoutComment = stripComment(rawLine);
  let rest = withoutComment.trim();
  let label = null;
  const labelMatch = rest.match(/^([A-Za-z_][A-Za-z0-9_]*):\s*(.*)$/);
  if (labelMatch) {
    label = labelMatch[1];
    rest = labelMatch[2].trim();
  }
  if (rest === "") return { label, mnemonic: null, operand: "" };
  const spaceIndex = rest.search(/\s/);
  if (spaceIndex === -1) return { label, mnemonic: rest.toUpperCase(), operand: "" };
  return {
    label,
    mnemonic: rest.slice(0, spaceIndex).toUpperCase(),
    operand: rest.slice(spaceIndex).trim(),
  };
}
export function assemble(source, options = {}) {
  const origin = options.origin ?? 0x8000;
  const lines = String(source).split(/\r?\n/);
  const labels = {};
  const flags = { m: options.m ?? true, x: options.x ?? true };
  let pc = origin;
  const parsed = [];
  for (let lineNumber = 0; lineNumber < lines.length; lineNumber++) {
    const parsedLine = parseLine(lines[lineNumber]);
    parsed.push({ ...parsedLine, lineNumber: lineNumber + 1, pc });
    if (parsedLine.label) {
      if (Object.prototype.hasOwnProperty.call(labels, parsedLine.label)) {
        throw new Error(`duplicate label ${parsedLine.label} at line ${lineNumber + 1}`);
      }
      labels[parsedLine.label] = pc;
    }
    if (!parsedLine.mnemonic) continue;
    const mnemonic = parsedLine.mnemonic.toLowerCase();
    if (mnemonic === ".org") {
      pc = evaluateExpression(parsedLine.operand, labels, pc);
      parsed[parsed.length - 1].pc = pc;
      continue;
    }
    if (mnemonic === ".bank") continue;
    if (mnemonic === ".db" || mnemonic === ".byte") {
      pc += splitOperands(parsedLine.operand).length;
      continue;
    }
    if (mnemonic === ".dw" || mnemonic === ".word") {
      pc += splitOperands(parsedLine.operand).length * 2;
      continue;
    }
    if (mnemonic === ".dl") {
      pc += splitOperands(parsedLine.operand).length * 3;
      continue;
    }
    if (mnemonic === ".text") {
      const match = parsedLine.operand.match(/"([^"]*)"/);
      pc += match ? match[1].length : 0;
      continue;
    }
    if (mnemonic === ".fill") {
      const parts = splitOperands(parsedLine.operand);
      pc += evaluateExpression(parts[0], labels, pc);
      continue;
    }
    const mode = inferMode(parsedLine.mnemonic, parsedLine.operand, labels, flags);
    const entry = findOpcode(parsedLine.mnemonic, mode);
    if (!entry) throw new Error(`no opcode for ${parsedLine.mnemonic} mode ${mode} at line ${lineNumber + 1}`);
    parsed[parsed.length - 1].mode = mode;
    parsed[parsed.length - 1].entry = entry;
    pc += 1 + operandSize(mode, flags);
    if (parsedLine.mnemonic === "REP") {
      const value = safeEvaluate(parsedLine.operand.replace(/^#/, ""), labels) ?? 0;
      if (value & 0x20) flags.m = false;
      if (value & 0x10) flags.x = false;
    }
    if (parsedLine.mnemonic === "SEP") {
      const value = safeEvaluate(parsedLine.operand.replace(/^#/, ""), labels) ?? 0;
      if (value & 0x20) flags.m = true;
      if (value & 0x10) flags.x = true;
    }
  }
  const output = [];
  const listing = [];
  const emitFlags = { m: options.m ?? true, x: options.x ?? true };
  let emitPc = origin;
  for (const item of parsed) {
    if (!item.mnemonic) continue;
    const mnemonicLower = item.mnemonic.toLowerCase();
    if (mnemonicLower === ".org") {
      const target = evaluateExpression(item.operand, labels, emitPc);
      while (emitPc < target) {
        output.push(0xea);
        emitPc++;
      }
      emitPc = target;
      continue;
    }
    if (mnemonicLower === ".bank") continue;
    if (mnemonicLower === ".db" || mnemonicLower === ".byte") {
      for (const part of splitOperands(item.operand)) {
        output.push(evaluateExpression(part, labels, emitPc) & 0xff);
        emitPc++;
      }
      continue;
    }
    if (mnemonicLower === ".dw" || mnemonicLower === ".word") {
      for (const part of splitOperands(item.operand)) {
        const value = evaluateExpression(part, labels, emitPc);
        output.push(value & 0xff, (value >> 8) & 0xff);
        emitPc += 2;
      }
      continue;
    }
    if (mnemonicLower === ".dl") {
      for (const part of splitOperands(item.operand)) {
        const value = evaluateExpression(part, labels, emitPc);
        output.push(value & 0xff, (value >> 8) & 0xff, (value >> 16) & 0xff);
        emitPc += 3;
      }
      continue;
    }
    if (mnemonicLower === ".text") {
      const match = item.operand.match(/"([^"]*)"/);
      if (match) {
        for (const ch of match[1]) {
          output.push(ch.charCodeAt(0) & 0xff);
          emitPc++;
        }
      }
      continue;
    }
    if (mnemonicLower === ".fill") {
      const parts = splitOperands(item.operand);
      const count = evaluateExpression(parts[0], labels, emitPc);
      const fillValue = parts[1] ? evaluateExpression(parts[1], labels, emitPc) & 0xff : 0;
      for (let i = 0; i < count; i++) output.push(fillValue);
      emitPc += count;
      continue;
    }
    const mode = item.mode ?? inferMode(item.mnemonic, item.operand, labels, emitFlags);
    const entry = item.entry ?? findOpcode(item.mnemonic, mode);
    const instructionSize = 1 + operandSize(mode, emitFlags);
    const value = extractOperandValue(mode, item.operand, labels, emitPc);
    const encoded = encodeOperand(mode, value, emitPc, instructionSize);
    const bytes = [entry.opcode, ...encoded];
    listing.push({ pc: emitPc, line: item.lineNumber, mnemonic: item.mnemonic, mode, bytes: [...bytes] });
    output.push(...bytes);
    emitPc += bytes.length;
    if (item.mnemonic === "REP") {
      if (value & 0x20) emitFlags.m = false;
      if (value & 0x10) emitFlags.x = false;
    }
    if (item.mnemonic === "SEP") {
      if (value & 0x20) emitFlags.m = true;
      if (value & 0x10) emitFlags.x = true;
    }
  }
  return {
    bytes: Uint8Array.from(output),
    origin,
    labels: { ...labels },
    listing,
    size: output.length,
  };
}
export function assembleToRomProgram(source, options = {}) {
  return assemble(source, options).bytes;
}
export function formatDisassembly(decodedList) {
  return decodedList.map((item) => {
    const addr = item.address.toString(16).toUpperCase().padStart(4, "0");
    const bytes = item.bytes.join(" ").padEnd(11, " ");
    return `$${addr}: ${bytes} ${item.text}`;
  }).join("\n");
}
export { DIRECTIVES };
