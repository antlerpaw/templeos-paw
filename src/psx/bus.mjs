// PSX system bus: RAM, scratchpad, BIOS ROM, IO dispatch, IRQ controller.
export const IRQ = {
  VBLANK: 0,
  GPU: 1,
  CDROM: 2,
  DMA: 3,
  TIMER0: 4,
  TIMER1: 5,
  TIMER2: 6,
  CONTROLLER: 7,
  SIO: 8,
  SPU: 9,
  LIGHTPEN: 10,
};
export function toPhysical(addr) {
  addr = addr >>> 0;
  if (addr >= 0x80000000 && addr < 0xa0000000) return addr - 0x80000000;
  if (addr >= 0xa0000000 && addr < 0xc0000000) return addr - 0xa0000000;
  if (addr >= 0xfffe0000) return addr;
  return addr;
}
export class Bus {
  constructor() {
    this.ram = new Uint8Array(2 * 1024 * 1024);
    this.scratch = new Uint8Array(1024);
    this.bios = new Uint8Array(512 * 1024);
    this.expansion1 = new Uint8Array(8192);
    this.ioHandlers = [];
    this.ioRegs = new Map();
    this.iStat = 0;
    this.iMask = 0;
    this.cacheControl = 0;
    this.ramSizeReg = 0x00000b88;
    this.memControl1 = 0x1f000000;
    this.memControl2 = 0x00031125;
    this.onIrq = null;
    this.openBusValue = 0xffffffff;
    this.lastRead = 0xffffffff;
  }
  reset() {
    this.ram.fill(0);
    this.scratch.fill(0);
    this.expansion1.fill(0xff);
    this.ioRegs.clear();
    this.iStat = 0;
    this.iMask = 0;
    this.cacheControl = 0;
    this.lastRead = 0xffffffff;
  }
  loadBios(bytes) {
    const n = Math.min(bytes.length, this.bios.length);
    this.bios.fill(0);
    this.bios.set(bytes.subarray ? bytes.subarray(0, n) : bytes.slice(0, n));
    return n;
  }
  registerIo(base, size, handler) {
    this.ioHandlers.push({ base: base >>> 0, size, handler });
    this.ioHandlers.sort((a, b) => a.base - b.base);
  }
  findIo(phys) {
    for (const entry of this.ioHandlers) {
      if (phys >= entry.base && phys < entry.base + entry.size) return entry;
    }
    return null;
  }
  raiseIrq(bit) {
    this.iStat |= 1 << bit;
    if (this.onIrq) this.onIrq(bit, this.iStat & this.iMask);
  }
  irqPending() {
    return (this.iStat & this.iMask) !== 0;
  }
  readRaw(phys, size) {
    if (phys < 0x00800000) return this.readBytes(this.ram, phys & 0x1fffff, size);
    if (phys >= 0x1f000000 && phys < 0x1f002000) {
      return this.readBytes(this.expansion1, phys - 0x1f000000, size);
    }
    if (phys >= 0x1f800000 && phys < 0x1f800400) {
      return this.readBytes(this.scratch, phys - 0x1f800000, size);
    }
    if (phys >= 0x1fc00000 && phys < 0x1fc80000) {
      return this.readBytes(this.bios, phys - 0x1fc00000, size);
    }
    if (phys === 0xfffe0130) return this.cacheControl;
    if (phys >= 0x1f801000 && phys < 0x1f803000) return this.readIo(phys, size);
    return this.openBusValue;
  }
  writeRaw(phys, size, value) {
    value = value >>> 0;
    if (phys < 0x00800000) {
      this.writeBytes(this.ram, phys & 0x1fffff, size, value);
      return;
    }
    if (phys >= 0x1f000000 && phys < 0x1f002000) {
      this.writeBytes(this.expansion1, phys - 0x1f000000, size, value);
      return;
    }
    if (phys >= 0x1f800000 && phys < 0x1f800400) {
      this.writeBytes(this.scratch, phys - 0x1f800000, size, value);
      return;
    }
    if (phys >= 0x1fc00000 && phys < 0x1fc80000) return;
    if (phys === 0xfffe0130) {
      this.cacheControl = value;
      return;
    }
    if (phys >= 0x1f801000 && phys < 0x1f803000) {
      this.writeIo(phys, size, value);
      return;
    }
  }
  readBytes(buf, offset, size) {
    let v = 0;
    for (let i = 0; i < size; i++) v |= buf[(offset + i) % buf.length] << (8 * i);
    return v >>> 0;
  }
  writeBytes(buf, offset, size, value) {
    for (let i = 0; i < size; i++) {
      buf[(offset + i) % buf.length] = (value >> (8 * i)) & 0xff;
    }
  }
  readIo(phys, size) {
    if (phys === 0x1f801070) return this.maskSize(this.iStat, size);
    if (phys === 0x1f801074) return this.maskSize(this.iMask, size);
    if (phys === 0x1f801060) return this.maskSize(this.ramSizeReg, size);
    if (phys === 0x1f801000) return this.maskSize(this.memControl1, size);
    if (phys === 0x1f801004) return this.maskSize(this.memControl2, size);
    const entry = this.findIo(phys);
    if (entry && entry.handler.read) {
      const v = entry.handler.read(phys - entry.base, size) >>> 0;
      return this.maskSize(v, size);
    }
    const aligned = phys & ~3;
    const stored = this.ioRegs.get(aligned) || 0;
    const shift = (phys & 3) * 8;
    return this.maskSize(stored >>> shift, size);
  }
  writeIo(phys, size, value) {
    if (phys === 0x1f801070) {
      this.iStat &= value & 0x7ff;
      return;
    }
    if (phys === 0x1f801074) {
      this.iMask = value & 0x7ff;
      return;
    }
    if (phys === 0x1f801060) {
      this.ramSizeReg = value;
      return;
    }
    if (phys === 0x1f801000) {
      this.memControl1 = value;
      return;
    }
    if (phys === 0x1f801004) {
      this.memControl2 = value;
      return;
    }
    const entry = this.findIo(phys);
    if (entry && entry.handler.write) {
      entry.handler.write(phys - entry.base, size, value >>> 0);
      return;
    }
    const aligned = phys & ~3;
    const shift = (phys & 3) * 8;
    const mask = size === 4 ? 0xffffffff : ((1 << (size * 8)) - 1) << shift;
    const old = this.ioRegs.get(aligned) || 0;
    this.ioRegs.set(aligned, ((old & ~mask) | ((value << shift) & mask)) >>> 0);
  }
  maskSize(v, size) {
    if (size === 1) return v & 0xff;
    if (size === 2) return v & 0xffff;
    return v >>> 0;
  }
  read8(addr) {
    const v = this.readRaw(toPhysical(addr), 1) & 0xff;
    this.lastRead = v;
    return v;
  }
  read16(addr) {
    const v = this.readRaw(toPhysical(addr), 2) & 0xffff;
    this.lastRead = v;
    return v;
  }
  read32(addr) {
    const v = this.readRaw(toPhysical(addr), 4) >>> 0;
    this.lastRead = v;
    return v;
  }
  write8(addr, v) {
    this.writeRaw(toPhysical(addr), 1, v & 0xff);
  }
  write16(addr, v) {
    this.writeRaw(toPhysical(addr), 2, v & 0xffff);
  }
  write32(addr, v) {
    this.writeRaw(toPhysical(addr), 4, v >>> 0);
  }
  dmaRead32(addr) {
    return this.read32(addr & 0x1ffffc);
  }
  dmaWrite32(addr, v) {
    this.write32(addr & 0x1ffffc, v);
  }
  snapshot() {
    return {
      ram: new Uint8Array(this.ram),
      scratch: new Uint8Array(this.scratch),
      iStat: this.iStat,
      iMask: this.iMask,
      cacheControl: this.cacheControl,
      ramSizeReg: this.ramSizeReg,
    };
  }
  restore(s) {
    this.ram.set(s.ram);
    this.scratch.set(s.scratch);
    this.iStat = s.iStat;
    this.iMask = s.iMask;
    this.cacheControl = s.cacheControl;
    this.ramSizeReg = s.ramSizeReg;
  }
}
