// ELF64 loader simulation: build, parse, validate and map executables.
import {
  PAGE_SIZE, PROT_READ, PROT_WRITE, PROT_EXEC, MAP_PRIVATE, MAP_ANONYMOUS,
  MAP_FIXED, alignDown, alignUp, fail,
} from './constants.mjs';

export const ELF_MAGIC = [0x7f, 0x45, 0x4c, 0x46];
export const ET_NONE = 0; export const ET_REL = 1; export const ET_EXEC = 2;
export const ET_DYN = 3; export const ET_CORE = 4;
export const EM_X86_64 = 62; export const EM_AARCH64 = 183; export const EM_RISCV = 243;
export const PT_NULL = 0; export const PT_LOAD = 1; export const PT_DYNAMIC = 2;
export const PT_INTERP = 3; export const PT_NOTE = 4; export const PT_PHDR = 6;
export const PT_TLS = 7; export const PT_GNU_STACK = 0x6474e551;
export const PF_X = 1; export const PF_W = 2; export const PF_R = 4;
export const AT_NULL = 0; export const AT_PHDR = 3; export const AT_PHENT = 4;
export const AT_PHNUM = 5; export const AT_PAGESZ = 6; export const AT_BASE = 7;
export const AT_ENTRY = 9; export const AT_UID = 11; export const AT_EUID = 12;
export const AT_GID = 13; export const AT_EGID = 14; export const AT_RANDOM = 25;
const EHDR_SIZE = 64;
const PHDR_SIZE = 56;

export function pfToProt(pflags) {
  let prot = 0;
  if (pflags & PF_R) prot |= PROT_READ;
  if (pflags & PF_W) prot |= PROT_WRITE;
  if (pflags & PF_X) prot |= PROT_EXEC;
  return prot;
}
export function protToPf(prot) {
  let pflags = 0;
  if (prot & PROT_READ) pflags |= PF_R;
  if (prot & PROT_WRITE) pflags |= PF_W;
  if (prot & PROT_EXEC) pflags |= PF_X;
  return pflags;
}

export function buildElf({
  entry = 0x400100, type = ET_EXEC, machine = EM_X86_64, segments = null,
  interp = null, osabi = 0,
} = {}) {
  const segs = segments ?? [{
    vaddr: 0x400000, data: new TextEncoder().encode('\x7fELF paw program\n'),
    memSize: PAGE_SIZE, pflags: PF_R | PF_X, align: PAGE_SIZE, name: 'text',
  }];
  const interpBytes = interp ? new TextEncoder().encode(`${interp}\0`) : null;
  const phnum = segs.length + (interpBytes ? 1 : 0);
  let offset = EHDR_SIZE + phnum * PHDR_SIZE;
  const laidOut = segs.map((seg) => {
    const data = seg.data instanceof Uint8Array ? seg.data : new Uint8Array(seg.data ?? []);
    const align = seg.align ?? PAGE_SIZE;
    // p_vaddr mod p_align must equal p_offset mod p_align.
    const wanted = ((seg.vaddr % align) + align) % align;
    offset = alignUp(offset - wanted, align) + wanted;
    if (offset < EHDR_SIZE + phnum * PHDR_SIZE) offset += align;
    const laid = { ...seg, data, offset, fileSize: data.length, align,
      memSize: Math.max(seg.memSize ?? data.length, data.length) };
    offset += data.length;
    return laid;
  });
  let interpOffset = 0;
  if (interpBytes) { interpOffset = offset; offset += interpBytes.length; }
  const bytes = new Uint8Array(offset);
  const view = new DataView(bytes.buffer);
  bytes.set(ELF_MAGIC, 0);
  bytes[4] = 2; // ELFCLASS64
  bytes[5] = 1; // little endian
  bytes[6] = 1; // version
  bytes[7] = osabi;
  view.setUint16(16, type, true);
  view.setUint16(18, machine, true);
  view.setUint32(20, 1, true);
  view.setBigUint64(24, BigInt(entry), true);
  view.setBigUint64(32, BigInt(EHDR_SIZE), true); // phoff
  view.setBigUint64(40, 0n, true); // shoff
  view.setUint32(48, 0, true); // flags
  view.setUint16(52, EHDR_SIZE, true);
  view.setUint16(54, PHDR_SIZE, true);
  view.setUint16(56, phnum, true);
  view.setUint16(58, 64, true);
  view.setUint16(60, 0, true);
  view.setUint16(62, 0, true);
  let phIndex = 0;
  const writePhdr = ({ type: ptype, pflags, offset: poff, vaddr, fileSize, memSize, align }) => {
    const base = EHDR_SIZE + phIndex * PHDR_SIZE;
    view.setUint32(base, ptype, true);
    view.setUint32(base + 4, pflags, true);
    view.setBigUint64(base + 8, BigInt(poff), true);
    view.setBigUint64(base + 16, BigInt(vaddr), true);
    view.setBigUint64(base + 24, BigInt(vaddr), true);
    view.setBigUint64(base + 32, BigInt(fileSize), true);
    view.setBigUint64(base + 40, BigInt(memSize), true);
    view.setBigUint64(base + 48, BigInt(align), true);
    phIndex++;
  };
  if (interpBytes) {
    writePhdr({ type: PT_INTERP, pflags: PF_R, offset: interpOffset, vaddr: 0,
      fileSize: interpBytes.length, memSize: interpBytes.length, align: 1 });
    bytes.set(interpBytes, interpOffset);
  }
  for (const seg of laidOut) {
    writePhdr({ type: PT_LOAD, pflags: seg.pflags ?? PF_R, offset: seg.offset,
      vaddr: seg.vaddr, fileSize: seg.fileSize, memSize: seg.memSize, align: seg.align });
    bytes.set(seg.data, seg.offset);
  }
  return bytes;
}

export function parseElf(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input ?? []);
  if (bytes.length < EHDR_SIZE) fail('ENOEXEC', 'file too small for ELF header');
  for (let i = 0; i < 4; i++) {
    if (bytes[i] !== ELF_MAGIC[i]) fail('ENOEXEC', 'bad ELF magic');
  }
  if (bytes[4] !== 2) fail('ENOEXEC', 'only ELF64 supported');
  if (bytes[5] !== 1) fail('ENOEXEC', 'only little-endian ELF supported');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const header = {
    class: bytes[4], data: bytes[5], version: bytes[6], osabi: bytes[7],
    type: view.getUint16(16, true), machine: view.getUint16(18, true),
    entry: Number(view.getBigUint64(24, true)),
    phoff: Number(view.getBigUint64(32, true)),
    shoff: Number(view.getBigUint64(40, true)),
    flags: view.getUint32(48, true),
    ehsize: view.getUint16(52, true), phentsize: view.getUint16(54, true),
    phnum: view.getUint16(56, true), shentsize: view.getUint16(58, true),
    shnum: view.getUint16(60, true), shstrndx: view.getUint16(62, true),
  };
  if (header.phentsize !== 0 && header.phentsize < PHDR_SIZE) fail('ENOEXEC', 'bad phentsize');
  const programHeaders = [];
  for (let i = 0; i < header.phnum; i++) {
    const base = header.phoff + i * header.phentsize;
    if (base + PHDR_SIZE > bytes.length) fail('ENOEXEC', 'program header out of bounds');
    programHeaders.push({
      index: i,
      type: view.getUint32(base, true),
      pflags: view.getUint32(base + 4, true),
      offset: Number(view.getBigUint64(base + 8, true)),
      vaddr: Number(view.getBigUint64(base + 16, true)),
      paddr: Number(view.getBigUint64(base + 24, true)),
      fileSize: Number(view.getBigUint64(base + 32, true)),
      memSize: Number(view.getBigUint64(base + 40, true)),
      align: Number(view.getBigUint64(base + 48, true)),
    });
  }
  let interp = null;
  const interpPhdr = programHeaders.find((p) => p.type === PT_INTERP);
  if (interpPhdr) {
    const raw = bytes.subarray(interpPhdr.offset, interpPhdr.offset + interpPhdr.fileSize);
    interp = new TextDecoder().decode(raw).replace(/\0.*$/s, '');
  }
  return { header, programHeaders, interp, bytes, size: bytes.length };
}

export function validateElf(parsed, { machine = EM_X86_64 } = {}) {
  const problems = [];
  const { header, programHeaders, bytes } = parsed;
  if (![ET_EXEC, ET_DYN].includes(header.type)) problems.push(`type ${header.type} not executable`);
  if (machine !== null && header.machine !== machine) problems.push(`machine ${header.machine} != ${machine}`);
  const loads = programHeaders.filter((p) => p.type === PT_LOAD);
  if (loads.length === 0) problems.push('no PT_LOAD segments');
  for (const seg of loads) {
    if (seg.memSize < seg.fileSize) problems.push(`segment ${seg.index} memSize < fileSize`);
    if (seg.offset + seg.fileSize > bytes.length) problems.push(`segment ${seg.index} past EOF`);
    if (seg.align > 1 && (seg.vaddr % seg.align) !== (seg.offset % seg.align)) {
      problems.push(`segment ${seg.index} vaddr/offset alignment mismatch`);
    }
    if ((seg.pflags & PF_W) && (seg.pflags & PF_X)) problems.push(`segment ${seg.index} is W+X`);
  }
  const sorted = [...loads].sort((a, b) => a.vaddr - b.vaddr);
  for (let i = 1; i < sorted.length; i++) {
    const prevEnd = sorted[i - 1].vaddr + sorted[i - 1].memSize;
    if (sorted[i].vaddr < prevEnd && alignDown(sorted[i].vaddr) < alignDown(prevEnd)) {
      // Same-page overlap is tolerated by real loaders; full overlap is not.
      if (sorted[i].vaddr < sorted[i - 1].vaddr + sorted[i - 1].fileSize) {
        problems.push(`segments ${sorted[i - 1].index} and ${sorted[i].index} overlap`);
      }
    }
  }
  if (header.entry !== 0 && loads.length) {
    const inExec = loads.some((s) => (s.pflags & PF_X)
      && header.entry >= s.vaddr && header.entry < s.vaddr + s.memSize);
    if (!inExec) problems.push('entry point not in an executable segment');
  }
  return { ok: problems.length === 0, problems };
}

export function loadElf(input, addressSpace, { loadBias = 0, name = '' } = {}) {
  const parsed = input && input.header ? input : parseElf(input);
  const { ok, problems } = validateElf(parsed, { machine: null });
  // W+X is a warning in our sim, not fatal; other problems are.
  const fatal = problems.filter((p) => !p.includes('W+X'));
  if (fatal.length) fail('ENOEXEC', fatal.join('; '));
  const isDyn = parsed.header.type === ET_DYN;
  const bias = isDyn ? (loadBias || 0x555555554000) : 0;
  const mapped = [];
  let lowest = Infinity;
  let highest = 0;
  for (const seg of parsed.programHeaders) {
    if (seg.type !== PT_LOAD || seg.memSize === 0) continue;
    const start = alignDown(seg.vaddr + bias);
    const end = alignUp(seg.vaddr + bias + seg.memSize);
    const fileData = parsed.bytes.subarray(seg.offset, seg.offset + seg.fileSize);
    // Back the region with a padded copy so demand paging sees segment bytes
    // at the right in-page offset and zeroes beyond fileSize (BSS).
    const backing = new Uint8Array(end - start);
    backing.set(fileData, (seg.vaddr + bias) - start);
    addressSpace.mmap({
      length: end - start, address: start,
      flags: MAP_PRIVATE | MAP_ANONYMOUS | MAP_FIXED,
      prot: pfToProt(seg.pflags), file: backing, fileOffset: 0,
      name: name || `elf:${seg.index}`,
    });
    mapped.push({ start, end, vaddr: seg.vaddr + bias, prot: pfToProt(seg.pflags),
      fileSize: seg.fileSize, memSize: seg.memSize });
    lowest = Math.min(lowest, start);
    highest = Math.max(highest, end);
  }
  const entry = parsed.header.entry + bias;
  // Heap starts after the last segment, page aligned (classic brk base).
  addressSpace.brkBase = alignUp(highest);
  addressSpace.brkCurrent = addressSpace.brkBase;
  const auxv = [
    [AT_PHDR, (lowest === Infinity ? 0 : lowest) + parsed.header.phoff],
    [AT_PHENT, parsed.header.phentsize], [AT_PHNUM, parsed.header.phnum],
    [AT_PAGESZ, PAGE_SIZE], [AT_BASE, bias], [AT_ENTRY, entry], [AT_NULL, 0],
  ];
  return {
    entry, loadBias: bias, mapped, interp: parsed.interp, auxv,
    lowest: lowest === Infinity ? 0 : lowest, highest,
    header: parsed.header, warnings: problems.filter((p) => p.includes('W+X')),
  };
}

export function elfSummary(input) {
  const parsed = input && input.header ? input : parseElf(input);
  const typeNames = { 0: 'NONE', 1: 'REL', 2: 'EXEC', 3: 'DYN', 4: 'CORE' };
  const machineNames = { 62: 'x86-64', 183: 'aarch64', 243: 'riscv' };
  const phdrNames = { 0: 'NULL', 1: 'LOAD', 2: 'DYNAMIC', 3: 'INTERP', 4: 'NOTE', 6: 'PHDR', 7: 'TLS' };
  const lines = [
    `ELF64 ${typeNames[parsed.header.type] ?? parsed.header.type} ${machineNames[parsed.header.machine] ?? parsed.header.machine} entry=0x${parsed.header.entry.toString(16)}`,
  ];
  if (parsed.interp) lines.push(`interp: ${parsed.interp}`);
  for (const p of parsed.programHeaders) {
    const perms = `${p.pflags & PF_R ? 'r' : '-'}${p.pflags & PF_W ? 'w' : '-'}${p.pflags & PF_X ? 'x' : '-'}`;
    lines.push(`${(phdrNames[p.type] ?? `PT_${p.type}`).padEnd(8)} vaddr=0x${p.vaddr.toString(16)} file=${p.fileSize} mem=${p.memSize} ${perms}`);
  }
  return lines.join('\n');
}
export function isElf(bytes) {
  return bytes && bytes.length >= 4 && ELF_MAGIC.every((b, i) => bytes[i] === b);
}
