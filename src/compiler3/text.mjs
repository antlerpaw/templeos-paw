import {
  BasicBlock, IRFunction, IRModule, Instruction, Terminator,
  constValue, varValue,
} from "./ir.mjs";

export function printModule(module) {
  return module.toString();
}
export function printFunction(fn) {
  return fn.toString();
}
function parseValue(token, type = "i32") {
  const clean = token.trim().replace(/,$/, "");
  if (clean.startsWith("%")) return varValue(clean.slice(1), type);
  const numeric = Number(clean);
  if (!Number.isNaN(numeric)) return constValue(numeric, type);
  throw new Error(`cannot parse value ${token}`);
}
function splitTopLevel(text) {
  const parts = [];
  let depth = 0;
  let current = "";
  for (const char of text) {
    if (char === "(" || char === "[") depth++;
    if (char === ")" || char === "]") depth--;
    if (char === "," && depth === 0) {
      parts.push(current.trim());
      current = "";
    } else {
      current += char;
    }
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}
function parseTypedValue(text) {
  const match = text.trim().match(/^(i1|i8|i16|i32|i64|f32|f64|ptr)\s+(.+)$/);
  if (match) return parseValue(match[2], match[1]);
  return parseValue(text);
}
export function parseModule(source, name = "parsed") {
  const module = new IRModule(name);
  const lines = source.split("\n").map((line) => line.replace(/;.*$/, "").trim()).filter(Boolean);
  let currentFn = null;
  let currentBlock = null;
  for (const line of lines) {
    if (line.startsWith("define ")) {
      const match = line.match(/^define\s+(\w+)\s+@([\w.]+)\((.*)\)\s*\{$/);
      if (!match) throw new Error(`cannot parse function header: ${line}`);
      const params = match[3].trim() ? splitTopLevel(match[3]).map((part) => {
        const paramMatch = part.match(/^(\w+)\s+%([\w.]+)$/);
        if (!paramMatch) throw new Error(`cannot parse parameter ${part}`);
        return { type: paramMatch[1], name: paramMatch[2] };
      }) : [];
      currentFn = module.createFunction(match[2], params, match[1]);
      currentBlock = null;
      continue;
    }
    if (line.startsWith("declare ")) {
      const match = line.match(/^declare\s+(\w+)\s+@([\w.]+)\((.*)\)$/);
      if (!match) throw new Error(`cannot parse declaration: ${line}`);
      const params = match[3].trim() ? splitTopLevel(match[3]).map((type, index) => ({ type, name: `arg${index}` })) : [];
      module.createFunction(match[2], params, match[1], { declaration: true });
      continue;
    }
    if (line === "}") {
      currentFn = null;
      currentBlock = null;
      continue;
    }
    if (!currentFn) continue;
    const labelMatch = line.match(/^([\w.]+):$/);
    if (labelMatch) {
      currentBlock = currentFn.addBlock(labelMatch[1]);
      continue;
    }
    if (!currentBlock) {
      currentBlock = currentFn.addBlock("entry");
    }
    parseLine(currentFn, currentBlock, line);
  }
  return module;
}
function parseLine(fn, block, line) {
  if (line.startsWith("ret")) {
    if (line === "ret void") block.setTerminator(Terminator.ret(null));
    else {
      const rest = line.slice(4).trim();
      block.setTerminator(Terminator.ret(parseTypedValue(rest)));
    }
    return;
  }
  if (line === "unreachable") {
    block.setTerminator(Terminator.unreachable());
    return;
  }
  if (line.startsWith("br label")) {
    block.setTerminator(Terminator.br(line.match(/%([\w.]+)/)[1]));
    return;
  }
  if (line.startsWith("br i1")) {
    const match = line.match(/^br i1\s+([^,]+),\s*label %([\w.]+),\s*label %([\w.]+)$/);
    if (!match) throw new Error(`cannot parse branch: ${line}`);
    block.setTerminator(Terminator.condbr(parseValue(match[1], "i1"), match[2], match[3]));
    return;
  }
  if (line.startsWith("store ")) {
    const parts = splitTopLevel(line.slice(6));
    const value = parseTypedValue(parts[0]);
    const pointer = parseTypedValue(parts[1]);
    block.append(new Instruction("store", null, [pointer, value], { type: "void" }));
    return;
  }
  const assign = line.match(/^%([\w.]+)\s*=\s*(.+)$/);
  if (!assign) throw new Error(`cannot parse line: ${line}`);
  const dest = assign[1];
  const rest = assign[2].trim();
  const op = rest.split(/\s+/)[0];
  if (op === "phi") {
    const type = rest.split(/\s+/)[1];
    const incoming = [];
    const pattern = /\[\s*([^,\]]+),\s*%([\w.]+)\s*\]/g;
    let match;
    while ((match = pattern.exec(rest)) !== null) {
      incoming.push({ value: parseValue(match[1], type), block: match[2] });
    }
    block.append(new Instruction("phi", dest, [], { type, incoming }));
    return;
  }
  if (op === "alloca") {
    const parts = splitTopLevel(rest.slice("alloca".length).trim());
    block.append(new Instruction("alloca", dest, [], {
      type: "ptr", allocType: parts[0], allocSize: parts[1] ? Number(parts[1]) : 1,
    }));
    return;
  }
  if (op === "load") {
    const parts = splitTopLevel(rest.slice("load".length).trim());
    const type = parts[0];
    const pointer = parseTypedValue(parts[1]);
    block.append(new Instruction("load", dest, [pointer], { type, pure: false }));
    return;
  }
  if (op === "call") {
    const match = rest.match(/^call\s+(\w+)\s+@([\w.]+)\((.*)\)$/);
    if (!match) throw new Error(`cannot parse call: ${line}`);
    const args = match[3].trim() ? splitTopLevel(match[3]).map(parseTypedValue) : [];
    block.append(new Instruction("call", match[1] === "void" ? null : dest, args, { type: match[1], callee: match[2] }));
    return;
  }
  if (op === "const") {
    const parts = rest.split(/\s+/);
    block.append(new Instruction("const", dest, [parseValue(parts[2], parts[1])], { type: parts[1] }));
    return;
  }
  if (op === "copy") {
    const parts = rest.split(/\s+/);
    block.append(new Instruction("copy", dest, [parseValue(parts[2], parts[1])], { type: parts[1] }));
    return;
  }
  if (op === "select") {
    const parts = splitTopLevel(rest.slice("select".length).trim());
    const cond = parseValue(parts[0], "i1");
    const whenTrue = parseTypedValue(parts[1]);
    const whenFalse = parseTypedValue(parts[2]);
    block.append(new Instruction("select", dest, [cond, whenTrue, whenFalse], { type: whenTrue.type }));
    return;
  }
  if (["zext", "sext", "trunc", "sitofp", "fptosi", "neg", "not", "fneg"].includes(op)) {
    const match = rest.match(new RegExp(`^${op}\\s+(\\w+)\\s+([^\\s]+)(?:\\s+to\\s+(\\w+))?$`));
    if (!match) throw new Error(`cannot parse ${op}: ${line}`);
    const type = match[3] ?? match[1];
    block.append(new Instruction(op, dest, [parseValue(match[2], match[1])], { type }));
    return;
  }
  const binopMatch = rest.match(/^(\w+)\s+(\w+)\s+([^,]+),\s*(.+)$/);
  if (binopMatch) {
    const [, binop, type, left, right] = binopMatch;
    const resultType = ["eq", "ne", "lt", "le", "gt", "ge", "feq", "flt", "fle"].includes(binop) ? "i1" : type;
    block.append(new Instruction(binop, dest, [parseValue(left, type), parseValue(right, type)], { type: resultType }));
    return;
  }
  throw new Error(`cannot parse instruction: ${line}`);
}
export function roundTrip(module) {
  return parseModule(printModule(module), module.name);
}
