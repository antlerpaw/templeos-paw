// Compiler pipeline: source -> AST -> IR -> allocation -> assembly
// -> machine code -> ELF. Also lays out .rodata (string literals and
// global constants) and resolves/applies relocations for executables,
// or preserves them in a relocatable object.

import { parse, prettyPrint } from './parser.mjs';
import { lowerProgram, formatIR } from './ir.mjs';
import { generateProgram } from './codegen.mjs';
import { encodeProgram, formatAssembly } from './encoder.mjs';
import {
  buildExecutable, buildRelocatable, executableLayout, verifyElf,
  DEFAULT_BASE_ADDRESS, PAGE_SIZE,
} from './elf.mjs';
import { alignUp } from './regs.mjs';

export class CompileError extends Error {
  constructor(message) {
    super(message);
    this.name = 'CompileError';
  }
}

// Lay out string literals (NUL-terminated, 1-byte aligned) followed by
// global integer constants (8-byte aligned quads). Returns the bytes
// and each label's offset within .rodata.
export function layoutRodata(program) {
  const chunks = [];
  const offsets = new Map();
  let cursor = 0;
  const padTo = (alignment) => {
    const target = alignUp(cursor, alignment);
    if (target > cursor) {
      chunks.push(new Uint8Array(target - cursor));
      cursor = target;
    }
  };
  for (const entry of program.strings) {
    offsets.set(entry.label, cursor);
    chunks.push(entry.bytes);
    chunks.push(Uint8Array.from([0]));
    cursor += entry.bytes.length + 1;
  }
  for (const constant of program.constants) {
    if (constant.isString) continue;
    padTo(8);
    offsets.set(constant.name, cursor);
    const quad = new Uint8Array(8);
    new DataView(quad.buffer).setBigInt64(0, BigInt(constant.value), true);
    chunks.push(quad);
    cursor += 8;
  }
  const bytes = new Uint8Array(cursor);
  let position = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, position);
    position += chunk.length;
  }
  return { bytes, offsets };
}

function frontEnd(source) {
  const ast = parse(source);
  const program = lowerProgram(ast);
  return { ast, program };
}

export function compileToAssembly(source, options = {}) {
  const { ast, program } = frontEnd(source);
  const generated = generateProgram(program, {
    emitStart: options.emitStart ?? false,
    optimize: options.optimize,
  });
  return {
    ast,
    program,
    instructions: generated.instructions,
    assembly: formatAssembly(generated.instructions),
    allocations: generated.allocations,
    peepholeStats: generated.peepholeStats,
    irText: program.functions.map(formatIR).join('\n'),
    astText: prettyPrint(ast),
  };
}

// Compile to a static ELF executable. Two encoding passes: the first
// measures .text (instruction sizes never depend on label values
// because branches are always rel32), which fixes the .rodata
// address; the second resolves RIP-relative string references and
// internal calls. Extern calls cannot be resolved statically and are
// reported instead of silently producing a broken binary.
export function compile(source, options = {}) {
  const baseAddress = options.baseAddress ?? DEFAULT_BASE_ADDRESS;
  const { ast, program } = frontEnd(source);
  const hasMain = program.functions.some((fn) => fn.name === 'main');
  const emitStart = options.emitStart ?? hasMain;
  const generated = generateProgram(program, {
    emitStart,
    optimize: options.optimize,
  });
  const rodata = layoutRodata(program);

  const measure = encodeProgram(generated.instructions, { baseAddress: 0 });
  const layout = executableLayout(measure.bytes.length, rodata.bytes.length, baseAddress);
  const externalSymbols = new Map();
  for (const [label, offset] of rodata.offsets) {
    externalSymbols.set(label, layout.rodataVaddr + offset);
  }
  const encoded = encodeProgram(generated.instructions, {
    baseAddress: layout.textVaddr,
    symbols: externalSymbols,
  });
  if (encoded.bytes.length !== measure.bytes.length) {
    throw new CompileError('text size changed between layout passes');
  }
  const unresolved = encoded.relocations.filter(
    (reloc) => !encoded.allSymbols.has(reloc.symbol),
  );
  if (unresolved.length > 0 && !options.allowUnresolved) {
    const names = [...new Set(unresolved.map((reloc) => reloc.symbol))];
    throw new CompileError(
      `cannot link executable: unresolved symbol(s) ${names.join(', ')} `
      + '(use compileToObject for relocatable output)',
    );
  }
  const entryName = emitStart ? '_start' : (hasMain ? 'main' : program.functions[0]?.name);
  if (!entryName) throw new CompileError('program defines no functions');
  const entry = encoded.allSymbols.get(entryName);
  const elf = buildExecutable({
    text: encoded.bytes,
    rodata: rodata.bytes,
    entry,
    baseAddress,
  });
  const problems = verifyElf(elf.bytes);
  if (problems.length > 0) {
    throw new CompileError(`generated ELF is invalid: ${problems.join('; ')}`);
  }
  return {
    ast,
    program,
    instructions: generated.instructions,
    assembly: formatAssembly(generated.instructions),
    allocations: generated.allocations,
    peepholeStats: generated.peepholeStats,
    text: encoded.bytes,
    rodata: rodata.bytes,
    rodataOffsets: rodata.offsets,
    symbols: encoded.allSymbols,
    relocations: encoded.relocations,
    unresolved,
    entry,
    entryName,
    layout: elf.layout,
    elf: elf.bytes,
  };
}

// Compile to an ET_REL object: .text encoded at address 0, string
// references and extern calls preserved as .rela.text entries, string
// labels defined in .rodata. A linker resolves PC32/PLT32 addends.
export function compileToObject(source, options = {}) {
  const { ast, program } = frontEnd(source);
  const generated = generateProgram(program, {
    emitStart: options.emitStart ?? false,
    optimize: options.optimize,
  });
  const rodata = layoutRodata(program);
  const encoded = encodeProgram(generated.instructions, { baseAddress: 0 });
  const symbols = [];
  for (const [name, value] of encoded.symbols) {
    // Only function entry points are global; .L labels stay local and
    // are already resolved inside .text.
    if (!name.startsWith('.')) {
      symbols.push({ name, defined: true, section: '.text', value });
    }
  }
  for (const [label, offset] of rodata.offsets) {
    symbols.push({ name: label, defined: true, section: '.rodata', value: offset });
  }
  const relocations = encoded.relocations.map((reloc) => {
    if (!symbols.some((symbol) => symbol.name === reloc.symbol)) {
      symbols.push({ name: reloc.symbol, defined: false });
    }
    return reloc;
  });
  const object = buildRelocatable({
    text: encoded.bytes,
    rodata: rodata.bytes,
    symbols,
    relocations,
  });
  const problems = verifyElf(object.bytes);
  if (problems.length > 0) {
    throw new CompileError(`generated object is invalid: ${problems.join('; ')}`);
  }
  return {
    ast,
    program,
    instructions: generated.instructions,
    assembly: formatAssembly(generated.instructions),
    allocations: generated.allocations,
    peepholeStats: generated.peepholeStats,
    text: encoded.bytes,
    rodata: rodata.bytes,
    symbols: encoded.symbols,
    relocations,
    elf: object.bytes,
  };
}

export { PAGE_SIZE };
