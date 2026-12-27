import { u32, u64 } from "./util.mjs";
function isKseg0(a) { return a >= 0x80000000 && a < 0xa0000000; }
function isKseg1(a) { return a >= 0xa0000000 && a < 0xc0000000; }
function isKuseg(a) { return a < 0x80000000; }
export const COP0_INDEX = 0;
export const COP0_RANDOM = 1;
export const COP0_ENTRYLO0 = 2;
export const COP0_ENTRYLO1 = 3;
export const COP0_CONTEXT = 4;
export const COP0_PAGEMASK = 5;
export const COP0_WIRED = 6;
export const COP0_BADVADDR = 8;
export const COP0_COUNT = 9;
export const COP0_ENTRYHI = 10;
export const COP0_COMPARE = 11;
export const COP0_STATUS = 12;
export const COP0_CAUSE = 13;
export const COP0_EPC = 14;
export const COP0_PRID = 15;
export const COP0_CONFIG = 16;
export const COP0_LLADDR = 17;
export const COP0_WATCHLO = 18;
export const COP0_WATCHHI = 19;
export const COP0_XCONTEXT = 20;
export const COP0_TAGLO = 28;
export const COP0_TAGHI = 29;
export const COP0_ERROREPC = 30;
export const STATUS_IE = 1 << 0;
export const STATUS_EXL = 1 << 1;
export const STATUS_ERL = 1 << 2;
export const STATUS_KSU_MASK = 3 << 3;
export const STATUS_UX = 1 << 5;
export const STATUS_SX = 1 << 6;
export const STATUS_KX = 1 << 7;
export const STATUS_IM_MASK = 0xff << 8;
export const STATUS_DE = 1 << 16;
export const STATUS_CE = 1 << 17;
export const STATUS_CH = 1 << 18;
export const STATUS_SR = 1 << 20;
export const STATUS_TS = 1 << 21;
export const STATUS_BEV = 1 << 22;
export const STATUS_RE = 1 << 25;
export const STATUS_FR = 1 << 26;
export const STATUS_RP = 1 << 27;
export const STATUS_CU0 = 1 << 28;
export const STATUS_CU1 = 1 << 29;
export const STATUS_CU2 = 1 << 30;
export const STATUS_CU3 = 1 << 31;
export const CAUSE_EXCCODE_MASK = 0x1f << 2;
export const CAUSE_IP_MASK = 0xff << 8;
export const CAUSE_CE_MASK = 3 << 28;
export const CAUSE_BD = 1 << 31;
export const EXC_INT = 0;
export const EXC_MOD = 1;
export const EXC_TLBL = 2;
export const EXC_TLBS = 3;
export const EXC_ADEL = 4;
export const EXC_ADES = 5;
export const EXC_IBE = 6;
export const EXC_DBE = 7;
export const EXC_SYS = 8;
export const EXC_BP = 9;
export const EXC_RI = 10;
export const EXC_CPU = 11;
export const EXC_OV = 12;
export const EXC_TR = 13;
export const EXC_FPE = 15;
export const EXC_WATCH = 23;
export const EXCEPTION_NAMES = [
  "Interrupt", "TLBModification", "TLBLoadMiss", "TLBStoreMiss",
  "AddressErrorLoad", "AddressErrorStore", "InstructionBusError",
  "DataBusError", "Syscall", "Breakpoint", "ReservedInstruction",
  "CoprocessorUnusable", "Overflow", "Trap", "VirtualCoherencyInst",
  "FloatingPoint", "Reserved16", "Reserved17", "Reserved18",
  "Reserved19", "Reserved20", "Reserved21", "Reserved22",
  "Watch", "Reserved24", "Reserved25", "Reserved26",
  "Reserved27", "Reserved28", "Reserved29", "Reserved30",
  "VirtualCoherencyData",
];
export class MipsException extends Error {
  constructor(code, badVaddr = 0, coprocessor = 0) {
    super("MIPS exception " + code + " " + (EXCEPTION_NAMES[code] || ""));
    this.name = "MipsException";
    this.code = code;
    this.badVaddr = u32(badVaddr);
    this.coprocessor = coprocessor;
  }
}
export class TlbEntry {
  constructor() {
    this.vpn2 = 0;
    this.asid = 0;
    this.global = false;
    this.pageMask = 0;
    this.pfn = [0, 0];
    this.cache = [0, 0];
    this.dirty = [false, false];
    this.valid = [false, false];
  }
  pageSize() {
    return ((this.pageMask >>> 13) + 1) << 12;
  }
  matches(vaddr, asid) {
    const mask = ~(this.pageMask | 0x1fff);
    const entryVpn = (this.vpn2 << 13) & mask;
    const addrVpn = vaddr & mask;
    if (entryVpn !== addrVpn) {
      return false;
    }
    if (this.global) {
      return true;
    }
    return this.asid === asid;
  }
  halfIndex(vaddr) {
    const size = this.pageSize();
    if ((vaddr & size) !== 0) {
      return 1;
    }
    return 0;
  }
  translate(vaddr) {
    const half = this.halfIndex(vaddr);
    const size = this.pageSize();
    const offset = vaddr & (size - 1);
    const physical = u32((this.pfn[half] << 12) | offset);
    return { physical, half, valid: this.valid[half], dirty: this.dirty[half] };
  }
  loadFromCop0(cop0) {
    this.pageMask = u32(cop0.regs[COP0_PAGEMASK]);
    const entryHi = u32(cop0.regs[COP0_ENTRYHI]);
    this.vpn2 = entryHi >>> 13;
    this.asid = entryHi & 0xff;
    const lo0 = u32(cop0.regs[COP0_ENTRYLO0]);
    const lo1 = u32(cop0.regs[COP0_ENTRYLO1]);
    this.global = (lo0 & 1) !== 0 && (lo1 & 1) !== 0;
    this.valid[0] = (lo0 & 2) !== 0;
    this.dirty[0] = (lo0 & 4) !== 0;
    this.cache[0] = (lo0 >>> 3) & 7;
    this.pfn[0] = (lo0 >>> 6) & 0xfffff;
    this.valid[1] = (lo1 & 2) !== 0;
    this.dirty[1] = (lo1 & 4) !== 0;
    this.cache[1] = (lo1 >>> 3) & 7;
    this.pfn[1] = (lo1 >>> 6) & 0xfffff;
  }
  storeToCop0(cop0) {
    cop0.regs[COP0_PAGEMASK] = BigInt(this.pageMask);
    let entryHi = (this.vpn2 << 13) | (this.asid & 0xff);
    cop0.regs[COP0_ENTRYHI] = BigInt(u32(entryHi));
    cop0.regs[COP0_ENTRYLO0] = BigInt(this.encodeLo(0));
    cop0.regs[COP0_ENTRYLO1] = BigInt(this.encodeLo(1));
  }
  encodeLo(half) {
    let value = (this.pfn[half] & 0xfffff) << 6;
    value |= (this.cache[half] & 7) << 3;
    if (this.dirty[half]) {
      value |= 4;
    }
    if (this.valid[half]) {
      value |= 2;
    }
    if (this.global) {
      value |= 1;
    }
    return u32(value);
  }
  snapshot() {
    return {
      vpn2: this.vpn2,
      asid: this.asid,
      global: this.global,
      pageMask: this.pageMask,
      pfn: this.pfn.slice(),
      cache: this.cache.slice(),
      dirty: this.dirty.slice(),
      valid: this.valid.slice(),
    };
  }
  restore(data) {
    this.vpn2 = data.vpn2;
    this.asid = data.asid;
    this.global = data.global;
    this.pageMask = data.pageMask;
    this.pfn = data.pfn.slice();
    this.cache = data.cache.slice();
    this.dirty = data.dirty.slice();
    this.valid = data.valid.slice();
  }
}
export class Cop0 {
  constructor() {
    this.regs = new Array(32).fill(0n);
    this.tlb = [];
    for (let i = 0; i < 32; i += 1) {
      this.tlb.push(new TlbEntry());
    }
    this.reset();
  }
  reset() {
    this.regs.fill(0n);
    for (const entry of this.tlb) {
      entry.valid = [false, false];
      entry.vpn2 = 0;
      entry.asid = 0;
    }
    this.regs[COP0_PRID] = 0x00000b22n;
    this.regs[COP0_CONFIG] = 0x7006e463n;
    this.regs[COP0_STATUS] = BigInt(
      u32(STATUS_BEV | STATUS_FR | STATUS_CU1 | STATUS_ERL),
    );
    this.regs[COP0_RANDOM] = 31n;
    this.regs[COP0_WIRED] = 0n;
    this.countTimer = 0;
  }
  read(reg) {
    if (reg === COP0_RANDOM) {
      const wired = Number(this.regs[COP0_WIRED] & 31n);
      const span = 32 - wired;
      const value = wired + (this.countTimer % span);
      return BigInt(value);
    }
    return this.regs[reg & 31];
  }
  write(reg, value) {
    const v = u64(value);
    switch (reg & 31) {
      case COP0_RANDOM:
      case COP0_PRID:
      case COP0_BADVADDR:
        break;
      case COP0_COUNT:
        this.regs[COP0_COUNT] = v & 0xffffffffn;
        break;
      case COP0_COMPARE:
        this.regs[COP0_COMPARE] = v & 0xffffffffn;
        this.clearInterrupt(7);
        break;
      case COP0_CAUSE: {
        const writable = 0x00000300;
        const old = Number(this.regs[COP0_CAUSE]);
        this.regs[COP0_CAUSE] = BigInt(u32((old & ~writable) | (Number(v) & writable)));
        break;
      }
      case COP0_WIRED:
        this.regs[COP0_WIRED] = v & 31n;
        break;
      case COP0_INDEX:
        this.regs[COP0_INDEX] = v & 0x8000001fn;
        break;
      default:
        this.regs[reg & 31] = v;
        break;
    }
  }
  status() {
    return Number(this.regs[COP0_STATUS]) >>> 0;
  }
  cause() {
    return Number(this.regs[COP0_CAUSE]) >>> 0;
  }
  setStatus(value) {
    this.regs[COP0_STATUS] = BigInt(u32(value));
  }
  interruptsEnabled() {
    const status = this.status();
    if ((status & STATUS_IE) === 0) {
      return false;
    }
    if (status & STATUS_EXL) {
      return false;
    }
    if (status & STATUS_ERL) {
      return false;
    }
    return true;
  }
  pendingInterrupts() {
    const status = this.status();
    const cause = this.cause();
    const mask = (status >>> 8) & 0xff;
    const pending = (cause >>> 8) & 0xff;
    return mask & pending;
  }
  raiseInterrupt(line) {
    const cause = this.cause();
    const next = cause | (1 << (8 + (line & 7)));
    this.regs[COP0_CAUSE] = BigInt(u32(next));
  }
  clearInterrupt(line) {
    const cause = this.cause();
    const next = cause & ~(1 << (8 + (line & 7)));
    this.regs[COP0_CAUSE] = BigInt(u32(next));
  }
  tickCount(cycles) {
    this.countTimer += cycles;
    let count = Number(this.regs[COP0_COUNT]);
    count = u32(count + cycles);
    this.regs[COP0_COUNT] = BigInt(count);
    const compare = Number(this.regs[COP0_COMPARE]);
    if (compare !== 0 && count >= compare) {
      this.raiseInterrupt(7);
    }
  }
  currentAsid() {
    return Number(this.regs[COP0_ENTRYHI]) & 0xff;
  }
  tlbProbe() {
    const entryHi = Number(this.regs[COP0_ENTRYHI]);
    const vaddr = entryHi & 0xffffe000;
    const asid = entryHi & 0xff;
    for (let i = 0; i < this.tlb.length; i += 1) {
      if (this.tlb[i].matches(vaddr, asid)) {
        this.regs[COP0_INDEX] = BigInt(i);
        return i;
      }
    }
    this.regs[COP0_INDEX] = BigInt(0x80000000);
    return -1;
  }
  tlbRead() {
    const index = Number(this.regs[COP0_INDEX]) & 31;
    this.tlb[index].storeToCop0(this);
    return index;
  }
  tlbWriteIndexed() {
    const index = Number(this.regs[COP0_INDEX]) & 31;
    this.tlb[index].loadFromCop0(this);
    return index;
  }
  tlbWriteRandom() {
    const wired = Number(this.regs[COP0_WIRED]) & 31;
    const span = 32 - wired;
    const index = wired + (this.countTimer % span);
    this.tlb[index].loadFromCop0(this);
    return index;
  }
  translate(vaddr, write, instructionFetch = false) {
    const address = u32(vaddr);
    if (isKseg0(address) || isKseg1(address)) {
      return address & 0x1fffffff;
    }
    const asid = this.currentAsid();
    for (const entry of this.tlb) {
      if (!entry.matches(address, asid)) {
        continue;
      }
      const result = entry.translate(address);
      if (!result.valid) {
        throw new MipsException(write ? EXC_TLBS : EXC_TLBL, address);
      }
      if (write && !result.dirty) {
        throw new MipsException(EXC_MOD, address);
      }
      return result.physical;
    }
    if (isKuseg(address) || !instructionFetch) {
      this.setBadVaddr(address);
    }
    throw new MipsException(write ? EXC_TLBS : EXC_TLBL, address);
  }
  setBadVaddr(address) {
    this.regs[COP0_BADVADDR] = BigInt(u32(address));
    const context = Number(this.regs[COP0_CONTEXT]);
    const badVpn2 = (address >>> 13) & 0x7ffff;
    const nextContext = (context & 0xff800000) | (badVpn2 << 4);
    this.regs[COP0_CONTEXT] = BigInt(u32(nextContext));
    const xcontext = this.regs[COP0_XCONTEXT];
    const nextX = (xcontext & ~0xffffffffn) | BigInt(u32(badVpn2 << 4));
    this.regs[COP0_XCONTEXT] = nextX;
    const entryHi = Number(this.regs[COP0_ENTRYHI]);
    const nextHi = (address & 0xffffe000) | (entryHi & 0xff);
    this.regs[COP0_ENTRYHI] = BigInt(u32(nextHi));
  }
  enterException(code, epc, inDelaySlot, badVaddr, coprocessor = 0) {
    const status = this.status();
    let cause = this.cause();
    cause = (cause & ~CAUSE_EXCCODE_MASK) | ((code & 31) << 2);
    cause = (cause & ~CAUSE_CE_MASK) | ((coprocessor & 3) << 28);
    if (inDelaySlot) {
      cause |= CAUSE_BD;
    } else {
      cause &= ~CAUSE_BD;
    }
    this.regs[COP0_CAUSE] = BigInt(u32(cause));
    if ((status & STATUS_EXL) === 0) {
      const epcValue = inDelaySlot ? u32(epc - 4) : u32(epc);
      this.regs[COP0_EPC] = BigInt(epcValue);
    }
    if (badVaddr !== undefined && badVaddr !== null) {
      this.setBadVaddr(badVaddr);
    }
    this.setStatus(status | STATUS_EXL);
    const bev = (status & STATUS_BEV) !== 0;
    if (code === EXC_TLBL || code === EXC_TLBS) {
      if ((status & STATUS_EXL) === 0) {
        return bev ? 0xbfc00200 : 0x80000000;
      }
    }
    return bev ? 0xbfc00380 : 0x80000180;
  }
  eret() {
    const status = this.status();
    if (status & STATUS_ERL) {
      this.setStatus(status & ~STATUS_ERL);
      return Number(this.regs[COP0_ERROREPC]) >>> 0;
    }
    this.setStatus(status & ~STATUS_EXL);
    return Number(this.regs[COP0_EPC]) >>> 0;
  }
  snapshot() {
    return {
      regs: this.regs.map((v) => v.toString()),
      tlb: this.tlb.map((entry) => entry.snapshot()),
      countTimer: this.countTimer,
    };
  }
  restore(data) {
    this.regs = data.regs.map((v) => BigInt(v));
    for (let i = 0; i < this.tlb.length; i += 1) {
      this.tlb[i].restore(data.tlb[i]);
    }
    this.countTimer = data.countTimer || 0;
  }
}
