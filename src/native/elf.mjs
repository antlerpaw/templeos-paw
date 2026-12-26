// ELF64 writer and reader: ET_EXEC executables with PT_LOAD segments,
// and ET_REL relocatable objects with section headers, a symbol table
// and .rela.text relocations. Little-endian x86-64 (EM_X86_64) only.

import { alignUp } from './regs.mjs';

export const ELF_MAGIC = [0x7f, 0x45, 0x4c, 0x46]; // \x7fELF
export const ELFCLASS64 = 2;
export const ELFDATA2LSB = 1;
export const EV_CURRENT = 1;
export const ET_REL = 1;
export const ET_EXEC = 2;
export const EM_X86_64 = 62;
export const PT_LOAD = 1;
export const PF_X = 1;
export const PF_W = 2;
export const PF_R = 4;
export const SHT_NULL = 0;
export const SHT_PROGBITS = 1;
export const SHT_SYMTAB = 2;
export const SHT_STRTAB = 3;
export const SHT_RELA = 4;
export const SHT_NOBITS = 8;
export const SHF_WRITE = 0x1;
export const SHF_ALLOC = 0x2;
export const SHF_EXECINSTR = 0x4;
export const STB_LOCAL = 0;
export const STB_GLOBAL = 1;
export const STT_NOTYPE = 0;
export const STT_SECTION = 3;
export const R_X86_64_NONE = 0;
export const R_X86_64_64 = 1;
export const R_X86_64_PC32 = 2;
export const R_X86_64_PLT32 = 4;

export const RELOCATION_TYPES = {
  R_X86_64_NONE, R_X86_64_64, R_X86_64_PC32, R_X86_64_PLT32,
};
export const RELOCATION_NAMES = Object.fromEntries(
  Object.entries(RELOCATION_TYPES).map(([name, value]) => [value, name]),
);

export const ELF_HEADER_SIZE = 64;
export const PROGRAM_HEADER_SIZE = 56;
export const SECTION_HEADER_SIZE = 64;
export const SYMBOL_SIZE = 24;
export const RELA_SIZE = 24;
export const DEFAULT_BASE_ADDRESS = 0x400000;
export const PAGE_SIZE = 0x1000;

export class ElfError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ElfError';
  }
}

function writeEhdr(view, { type, entry, phoff, shoff, flags = 0, phnum, shnum, shstrndx }) {
  view.setUint8(0, ELF_MAGIC[0]);
  view.setUint8(1, ELF_MAGIC[1]);
  view.setUint8(2, ELF_MAGIC[2]);
  view.setUint8(3, ELF_MAGIC[3]);
  view.setUint8(4, ELFCLASS64);
  view.setUint8(5, ELFDATA2LSB);
  view.setUint8(6, EV_CURRENT);
  view.setUint8(7, 0); // ELFOSABI_NONE / System V
  view.setUint8(8, 0); // ABI version
  for (let i = 9; i < 16; i += 1) view.setUint8(i, 0);
  view.setUint16(16, type, true);
  view.setUint16(18, EM_X86_64, true);
  view.setUint32(20, EV_CURRENT, true);
  view.setBigUint64(24, BigInt(entry), true);
  view.setBigUint64(32, BigInt(phoff), true);
  view.setBigUint64(40, BigInt(shoff), true);
  view.setUint32(48, flags, true);
  view.setUint16(52, ELF_HEADER_SIZE, true);
  view.setUint16(54, phnum > 0 ? PROGRAM_HEADER_SIZE : 0, true);
  view.setUint16(56, phnum, true);
  view.setUint16(58, shnum > 0 ? SECTION_HEADER_SIZE : 0, true);
  view.setUint16(60, shnum, true);
  view.setUint16(62, shstrndx, true);
}

function writePhdr(view, offset, segment) {
  view.setUint32(offset, segment.type, true);
  view.setUint32(offset + 4, segment.flags, true);
  view.setBigUint64(offset + 8, BigInt(segment.offset), true);
  view.setBigUint64(offset + 16, BigInt(segment.vaddr), true);
  view.setBigUint64(offset + 24, BigInt(segment.paddr ?? segment.vaddr), true);
  view.setBigUint64(offset + 32, BigInt(segment.filesz), true);
  view.setBigUint64(offset + 40, BigInt(segment.memsz ?? segment.filesz), true);
  view.setBigUint64(offset + 48, BigInt(segment.align ?? PAGE_SIZE), true);
}

// Layout for a static executable: ELF header + program headers in the
// first page (read-only, covered by the text segment), .text on the
// next page (R+X), .rodata on the page after that (R). Virtual
// addresses are congruent to file offsets modulo the page size, as
// PT_LOAD requires.
export function executableLayout(textLength, rodataLength, baseAddress = DEFAULT_BASE_ADDRESS) {
  if (baseAddress % PAGE_SIZE !== 0) {
    throw new ElfError(`base address 0x${baseAddress.toString(16)} is not page aligned`);
  }
  const segmentCount = rodataLength > 0 ? 2 : 1;
  const headerBytes = ELF_HEADER_SIZE + segmentCount * PROGRAM_HEADER_SIZE;
  const textOffset = PAGE_SIZE;
  const textVaddr = baseAddress + textOffset;
  const rodataOffset = alignUp(textOffset + textLength, PAGE_SIZE);
  const rodataVaddr = baseAddress + rodataOffset;
  const totalSize = rodataLength > 0 ? rodataOffset + rodataLength : textOffset + textLength;
  return {
    baseAddress, segmentCount, headerBytes,
    textOffset, textVaddr, rodataOffset, rodataVaddr, totalSize,
  };
}

export function buildExecutable({ text, rodata = new Uint8Array(0), entry, baseAddress = DEFAULT_BASE_ADDRESS }) {
  if (!(text instanceof Uint8Array) || text.length === 0) {
    throw new ElfError('executable needs a non-empty .text');
  }
  const layout = executableLayout(text.length, rodata.length, baseAddress);
  if (entry < layout.textVaddr || entry >= layout.textVaddr + text.length) {
    throw new ElfError(
      `entry 0x${entry.toString(16)} is outside .text `
      + `[0x${layout.textVaddr.toString(16)}, 0x${(layout.textVaddr + text.length).toString(16)})`,
    );
  }
  const bytes = new Uint8Array(layout.totalSize);
  const view = new DataView(bytes.buffer);
  writeEhdr(view, {
    type: ET_EXEC, entry, phoff: ELF_HEADER_SIZE, shoff: 0,
    phnum: layout.segmentCount, shnum: 0, shstrndx: 0,
  });
  // Segment 0 covers the headers and .text: file offset 0 at the base
  // address, so headers are readable and text is executable.
  writePhdr(view, ELF_HEADER_SIZE, {
    type: PT_LOAD, flags: PF_R | PF_X, offset: 0, vaddr: baseAddress,
    filesz: layout.textOffset + text.length,
    memsz: layout.textOffset + text.length,
    align: PAGE_SIZE,
  });
  if (rodata.length > 0) {
    writePhdr(view, ELF_HEADER_SIZE + PROGRAM_HEADER_SIZE, {
      type: PT_LOAD, flags: PF_R, offset: layout.rodataOffset,
      vaddr: layout.rodataVaddr, filesz: rodata.length,
      memsz: rodata.length, align: PAGE_SIZE,
    });
    bytes.set(rodata, layout.rodataOffset);
  }
  bytes.set(text, layout.textOffset);
  return { bytes, layout };
}

class StringTable {
  constructor() {
    this.bytes = [0];
    this.offsets = new Map([['', 0]]);
  }

  add(name) {
    let offset = this.offsets.get(name);
    if (offset === undefined) {
      offset = this.bytes.length;
      for (const byte of new TextEncoder().encode(name)) this.bytes.push(byte);
      this.bytes.push(0);
      this.offsets.set(name, offset);
    }
    return offset;
  }

  toUint8Array() {
    return Uint8Array.from(this.bytes);
  }
}

// ET_REL object: NULL, .text, .rodata, .rela.text, .symtab, .strtab,
// .shstrtab. Symbols: null, section symbols for .text/.rodata, then
// defined globals and undefined externs. Relocations reference symbol
// indices computed here, so callers pass them by name.
export function buildRelocatable({ text, rodata = new Uint8Array(0), symbols = [], relocations = [] }) {
  const strtab = new StringTable();
  const shstrtab = new StringTable();
  const sectionNames = ['', '.text', '.rodata', '.rela.text', '.symtab', '.strtab', '.shstrtab'];
  const nameOffsets = sectionNames.map((name) => shstrtab.add(name));

  const defined = symbols.filter((symbol) => symbol.defined);
  const undefinedSymbols = symbols.filter((symbol) => !symbol.defined);
  const symbolEntries = [
    { name: '', info: 0, shndx: 0, value: 0, size: 0 },
    { name: '', info: (STB_LOCAL << 4) | STT_SECTION, shndx: 1, value: 0, size: 0 },
    { name: '', info: (STB_LOCAL << 4) | STT_SECTION, shndx: 2, value: 0, size: 0 },
  ];
  const symbolIndex = new Map();
  for (const symbol of defined) {
    symbolIndex.set(symbol.name, symbolEntries.length);
    symbolEntries.push({
      name: symbol.name,
      info: (STB_GLOBAL << 4) | STT_NOTYPE,
      shndx: symbol.section === '.rodata' ? 2 : 1,
      value: symbol.value,
      size: symbol.size ?? 0,
    });
  }
  for (const symbol of undefinedSymbols) {
    symbolIndex.set(symbol.name, symbolEntries.length);
    symbolEntries.push({
      name: symbol.name,
      info: (STB_GLOBAL << 4) | STT_NOTYPE,
      shndx: 0, value: 0, size: 0,
    });
  }
  const firstGlobal = 3;

  const relaBytes = new Uint8Array(relocations.length * RELA_SIZE);
  const relaView = new DataView(relaBytes.buffer);
  relocations.forEach((reloc, index) => {
    const sym = symbolIndex.get(reloc.symbol);
    if (sym === undefined) {
      throw new ElfError(`relocation references unknown symbol ${reloc.symbol}`);
    }
    const type = typeof reloc.type === 'string' ? RELOCATION_TYPES[reloc.type] : reloc.type;
    if (type === undefined) throw new ElfError(`unknown relocation type ${reloc.type}`);
    const offset = index * RELA_SIZE;
    relaView.setBigUint64(offset, BigInt(reloc.offset), true);
    relaView.setBigUint64(offset + 8, (BigInt(sym) << 32n) | BigInt(type), true);
    relaView.setBigInt64(offset + 16, BigInt(reloc.addend ?? 0), true);
  });

  const symtabBytes = new Uint8Array(symbolEntries.length * SYMBOL_SIZE);
  const symView = new DataView(symtabBytes.buffer);
  symbolEntries.forEach((entry, index) => {
    const offset = index * SYMBOL_SIZE;
    symView.setUint32(offset, strtab.add(entry.name), true);
    symView.setUint8(offset + 4, entry.info);
    symView.setUint8(offset + 5, 0);
    symView.setUint16(offset + 6, entry.shndx, true);
    symView.setBigUint64(offset + 8, BigInt(entry.value), true);
    symView.setBigUint64(offset + 16, BigInt(entry.size), true);
  });

  const contents = [
    new Uint8Array(0), text, rodata, relaBytes, symtabBytes,
    strtab.toUint8Array(), shstrtab.toUint8Array(),
  ];
  const alignments = [0, 16, 16, 8, 8, 1, 1];
  const offsets = [];
  let cursor = ELF_HEADER_SIZE;
  contents.forEach((content, index) => {
    if (index === 0) {
      offsets.push(0);
      return;
    }
    cursor = alignUp(cursor, alignments[index]);
    offsets.push(cursor);
    cursor += content.length;
  });
  const shoff = alignUp(cursor, 8);
  const totalSize = shoff + sectionNames.length * SECTION_HEADER_SIZE;
  const bytes = new Uint8Array(totalSize);
  const view = new DataView(bytes.buffer);
  writeEhdr(view, {
    type: ET_REL, entry: 0, phoff: 0, shoff,
    phnum: 0, shnum: sectionNames.length, shstrndx: 6,
  });
  contents.forEach((content, index) => {
    if (index > 0) bytes.set(content, offsets[index]);
  });

  const sectionMeta = [
    { type: SHT_NULL, flags: 0, link: 0, info: 0, entsize: 0 },
    { type: SHT_PROGBITS, flags: SHF_ALLOC | SHF_EXECINSTR, link: 0, info: 0, entsize: 0 },
    { type: SHT_PROGBITS, flags: SHF_ALLOC, link: 0, info: 0, entsize: 0 },
    { type: SHT_RELA, flags: 0, link: 4, info: 1, entsize: RELA_SIZE },
    { type: SHT_SYMTAB, flags: 0, link: 5, info: firstGlobal, entsize: SYMBOL_SIZE },
    { type: SHT_STRTAB, flags: 0, link: 0, info: 0, entsize: 0 },
    { type: SHT_STRTAB, flags: 0, link: 0, info: 0, entsize: 0 },
  ];
  sectionMeta.forEach((meta, index) => {
    const offset = shoff + index * SECTION_HEADER_SIZE;
    view.setUint32(offset, nameOffsets[index], true);
    view.setUint32(offset + 4, meta.type, true);
    view.setBigUint64(offset + 8, BigInt(meta.flags), true);
    view.setBigUint64(offset + 16, 0n, true); // sh_addr: relocatable
    view.setBigUint64(offset + 24, BigInt(offsets[index]), true);
    view.setBigUint64(offset + 32, BigInt(contents[index].length), true);
    view.setUint32(offset + 40, meta.link, true);
    view.setUint32(offset + 44, meta.info, true);
    view.setBigUint64(offset + 48, BigInt(alignments[index]), true);
    view.setBigUint64(offset + 56, BigInt(meta.entsize), true);
  });
  return { bytes, symbolIndex, sectionNames };
}

function readString(bytes, offset) {
  let end = offset;
  while (end < bytes.length && bytes[end] !== 0) end += 1;
  return new TextDecoder().decode(bytes.slice(offset, end));
}

export function parseElf(bytes) {
  if (bytes.length < ELF_HEADER_SIZE) throw new ElfError('file too small for an ELF header');
  for (let i = 0; i < 4; i += 1) {
    if (bytes[i] !== ELF_MAGIC[i]) throw new ElfError('bad ELF magic');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const header = {
    elfClass: view.getUint8(4),
    dataEncoding: view.getUint8(5),
    version: view.getUint8(6),
    osabi: view.getUint8(7),
    type: view.getUint16(16, true),
    machine: view.getUint16(18, true),
    entry: Number(view.getBigUint64(24, true)),
    phoff: Number(view.getBigUint64(32, true)),
    shoff: Number(view.getBigUint64(40, true)),
    flags: view.getUint32(48, true),
    ehsize: view.getUint16(52, true),
    phentsize: view.getUint16(54, true),
    phnum: view.getUint16(56, true),
    shentsize: view.getUint16(58, true),
    shnum: view.getUint16(60, true),
    shstrndx: view.getUint16(62, true),
  };
  const programHeaders = [];
  for (let i = 0; i < header.phnum; i += 1) {
    const offset = header.phoff + i * header.phentsize;
    programHeaders.push({
      type: view.getUint32(offset, true),
      flags: view.getUint32(offset + 4, true),
      offset: Number(view.getBigUint64(offset + 8, true)),
      vaddr: Number(view.getBigUint64(offset + 16, true)),
      paddr: Number(view.getBigUint64(offset + 24, true)),
      filesz: Number(view.getBigUint64(offset + 32, true)),
      memsz: Number(view.getBigUint64(offset + 40, true)),
      align: Number(view.getBigUint64(offset + 48, true)),
    });
  }
  const rawSections = [];
  for (let i = 0; i < header.shnum; i += 1) {
    const offset = header.shoff + i * header.shentsize;
    rawSections.push({
      nameOffset: view.getUint32(offset, true),
      type: view.getUint32(offset + 4, true),
      flags: Number(view.getBigUint64(offset + 8, true)),
      addr: Number(view.getBigUint64(offset + 16, true)),
      offset: Number(view.getBigUint64(offset + 24, true)),
      size: Number(view.getBigUint64(offset + 32, true)),
      link: view.getUint32(offset + 40, true),
      info: view.getUint32(offset + 44, true),
      addralign: Number(view.getBigUint64(offset + 48, true)),
      entsize: Number(view.getBigUint64(offset + 56, true)),
    });
  }
  const shstr = rawSections[header.shstrndx];
  const sections = rawSections.map((section) => ({
    ...section,
    name: shstr ? readString(bytes, shstr.offset + section.nameOffset) : '',
  }));
  const symbols = [];
  const symtab = sections.find((section) => section.type === SHT_SYMTAB);
  if (symtab) {
    const strtab = sections[symtab.link];
    const count = symtab.size / SYMBOL_SIZE;
    for (let i = 0; i < count; i += 1) {
      const offset = symtab.offset + i * SYMBOL_SIZE;
      const info = view.getUint8(offset + 4);
      symbols.push({
        name: readString(bytes, strtab.offset + view.getUint32(offset, true)),
        info, bind: info >> 4, symbolType: info & 0xf,
        shndx: view.getUint16(offset + 6, true),
        value: Number(view.getBigUint64(offset + 8, true)),
        size: Number(view.getBigUint64(offset + 16, true)),
      });
    }
  }
  const relocations = [];
  for (const section of sections) {
    if (section.type !== SHT_RELA) continue;
    const count = section.size / RELA_SIZE;
    for (let i = 0; i < count; i += 1) {
      const offset = section.offset + i * RELA_SIZE;
      const info = view.getBigUint64(offset + 8, true);
      const type = Number(info & 0xffffffffn);
      const symbolIndex = Number(info >> 32n);
      relocations.push({
        section: sections[section.info]?.name,
        offset: Number(view.getBigUint64(offset, true)),
        type, typeName: RELOCATION_NAMES[type] ?? `R_${type}`,
        symbolIndex,
        symbol: symbols[symbolIndex]?.name,
        addend: Number(view.getBigInt64(offset + 16, true)),
      });
    }
  }
  return { header, programHeaders, sections, symbols, relocations };
}

// Structural checks a loader would care about. Returns a list of
// problems; an empty list means the file is well-formed.
export function verifyElf(bytes) {
  const problems = [];
  let parsed;
  try {
    parsed = parseElf(bytes);
  } catch (error) {
    return [error.message];
  }
  const { header, programHeaders } = parsed;
  if (header.elfClass !== ELFCLASS64) problems.push(`class ${header.elfClass} is not ELF64`);
  if (header.dataEncoding !== ELFDATA2LSB) problems.push('not little-endian');
  if (header.machine !== EM_X86_64) problems.push(`machine ${header.machine} is not x86-64`);
  if (header.ehsize !== ELF_HEADER_SIZE) problems.push(`ehsize ${header.ehsize} != 64`);
  if (header.type === ET_EXEC) {
    const loads = programHeaders.filter((ph) => ph.type === PT_LOAD);
    if (loads.length === 0) problems.push('executable has no PT_LOAD segment');
    for (const segment of loads) {
      if (segment.filesz > segment.memsz) problems.push('segment filesz exceeds memsz');
      if (segment.offset + segment.filesz > bytes.length) {
        problems.push('segment extends past end of file');
      }
      if (segment.align > 1 && segment.vaddr % segment.align !== segment.offset % segment.align) {
        problems.push('segment vaddr/offset not congruent modulo alignment');
      }
    }
    const entrySegment = loads.find(
      (segment) => header.entry >= segment.vaddr
        && header.entry < segment.vaddr + segment.memsz,
    );
    if (!entrySegment) problems.push('entry point is not inside any PT_LOAD segment');
    else if ((entrySegment.flags & PF_X) === 0) problems.push('entry segment is not executable');
  }
  if (header.type === ET_REL && parsed.sections.length === 0) {
    problems.push('relocatable object has no sections');
  }
  return problems;
}

export function formatElfSummary(bytes) {
  const { header, programHeaders, sections, symbols, relocations } = parseElf(bytes);
  const typeName = header.type === ET_EXEC ? 'EXEC' : header.type === ET_REL ? 'REL' : `${header.type}`;
  const lines = [
    `ELF64 ${typeName} x86-64 entry=0x${header.entry.toString(16)}`,
  ];
  for (const segment of programHeaders) {
    const flags = `${segment.flags & PF_R ? 'r' : '-'}${segment.flags & PF_W ? 'w' : '-'}${segment.flags & PF_X ? 'x' : '-'}`;
    lines.push(
      `  LOAD off=0x${segment.offset.toString(16)} vaddr=0x${segment.vaddr.toString(16)} `
      + `filesz=${segment.filesz} flags=${flags}`,
    );
  }
  for (const section of sections) {
    if (section.name) lines.push(`  section ${section.name} size=${section.size}`);
  }
  for (const symbol of symbols) {
    if (symbol.name) lines.push(`  symbol ${symbol.name} shndx=${symbol.shndx} value=${symbol.value}`);
  }
  for (const reloc of relocations) {
    lines.push(`  reloc ${reloc.typeName} ${reloc.symbol} + ${reloc.addend} at ${reloc.offset}`);
  }
  return lines.join('\n');
}
