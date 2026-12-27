import { U8, U16, hex16, hex8, bytesToAscii, assertRange } from "./util.mjs";
export const RAM_START = 0x0000;
export const RAM_END = 0xbfff;
export const RAM_SIZE = 0xc000;
export const IO_START = 0xc000;
export const IO_END = 0xcfff;
export const CART_START = 0xd000;
export const CART_END = 0xffff;
export const CART_WINDOW = 0x3000;
export const ZERO_PAGE = 0x0000;
export const STACK_PAGE = 0x0100;
export const RESET_VECTOR = 0xfffc;
export const IRQ_VECTOR = 0xfffe;
export const NMI_VECTOR = 0xfffa;
export class MemoryBus {
  constructor() {
    this.ram = new Uint8Array(RAM_SIZE);
    this.ioHandlers = new Map();
    this.cartridge = null;
    this.readWatchers = [];
    this.writeWatchers = [];
    this.accessLog = [];
    this.loggingEnabled = false;
    this.openBus = 0;
    this.cycle = 0;
    this.dma = { active: false, source: 0, dest: 0, length: 0, remaining: 0, stall: 0 };
    this.timer = { counter: 0, reload: 0, enabled: false, irqPending: false, divider: 0 };
    this.unmappedReads = 0;
    this.unmappedWrites = 0;
  }
  reset(clearRam = true) {
    if (clearRam) this.ram.fill(0);
    this.openBus = 0;
    this.cycle = 0;
    this.accessLog.length = 0;
    this.unmappedReads = 0;
    this.unmappedWrites = 0;
    this.dma.active = false;
    this.dma.remaining = 0;
    this.dma.stall = 0;
    this.timer.counter = 0;
    this.timer.reload = 0;
    this.timer.enabled = false;
    this.timer.irqPending = false;
    this.timer.divider = 0;
    if (this.cartridge) this.cartridge.reset();
  }
  attachCartridge(cartridge) {
    this.cartridge = cartridge;
  }
  detachCartridge() {
    const old = this.cartridge;
    this.cartridge = null;
    return old;
  }
  registerIo(base, size, readFn, writeFn, name = "io") {
    assertRange("io base", base, IO_START, IO_END);
    assertRange("io size", size, 1, IO_END - base + 1);
    this.ioHandlers.set(base, { base, size, readFn, writeFn, name });
    return this;
  }
  unregisterIo(base) {
    return this.ioHandlers.delete(base);
  }
  findIo(address) {
    for (const handler of this.ioHandlers.values()) {
      if (address >= handler.base && address < handler.base + handler.size) {
        return handler;
      }
    }
    return null;
  }
  addReadWatcher(start, end, callback) {
    const watcher = { start, end, callback, id: this.readWatchers.length + 1 };
    this.readWatchers.push(watcher);
    return watcher.id;
  }
  addWriteWatcher(start, end, callback) {
    const watcher = { start, end, callback, id: this.writeWatchers.length + 1 };
    this.writeWatchers.push(watcher);
    return watcher.id;
  }
  clearWatchers() {
    this.readWatchers.length = 0;
    this.writeWatchers.length = 0;
  }
  notifyRead(address, value) {
    for (const watcher of this.readWatchers) {
      if (address >= watcher.start && address <= watcher.end) {
        watcher.callback({ address, value, cycle: this.cycle, kind: "read" });
      }
    }
  }
  notifyWrite(address, value, oldValue) {
    for (const watcher of this.writeWatchers) {
      if (address >= watcher.start && address <= watcher.end) {
        watcher.callback({ address, value, oldValue, cycle: this.cycle, kind: "write" });
      }
    }
  }
  logAccess(kind, address, value) {
    if (!this.loggingEnabled) return;
    this.accessLog.push({ kind, address, value, cycle: this.cycle });
    if (this.accessLog.length > 100000) this.accessLog.splice(0, 10000);
  }
  read(address) {
    const addr = address & U16;
    let value;
    if (addr <= RAM_END) {
      value = this.ram[addr];
    } else if (addr >= IO_START && addr <= IO_END) {
      value = this.readIo(addr);
    } else if (this.cartridge) {
      value = this.cartridge.read(addr - CART_START, addr);
    } else {
      value = this.openBus;
      this.unmappedReads += 1;
    }
    value &= U8;
    this.openBus = value;
    this.logAccess("read", addr, value);
    this.notifyRead(addr, value);
    return value;
  }
  peek(address) {
    const addr = address & U16;
    if (addr <= RAM_END) return this.ram[addr];
    if (addr >= IO_START && addr <= IO_END) return this.peekIo(addr);
    if (this.cartridge) return this.cartridge.peek(addr - CART_START, addr);
    return this.openBus;
  }
  write(address, value) {
    const addr = address & U16;
    const byte = value & U8;
    const oldValue = this.peek(addr);
    if (addr <= RAM_END) {
      this.ram[addr] = byte;
    } else if (addr >= IO_START && addr <= IO_END) {
      this.writeIo(addr, byte);
    } else if (this.cartridge) {
      this.cartridge.write(addr - CART_START, byte, addr);
    } else {
      this.unmappedWrites += 1;
    }
    this.openBus = byte;
    this.logAccess("write", addr, byte);
    this.notifyWrite(addr, byte, oldValue);
  }
  read16(address) {
    const lo = this.read(address);
    const hi = this.read((address + 1) & U16);
    return lo | (hi << 8);
  }
  peek16(address) {
    const lo = this.peek(address);
    const hi = this.peek((address + 1) & U16);
    return lo | (hi << 8);
  }
  write16(address, value) {
    this.write(address, value & U8);
    this.write((address + 1) & U16, (value >> 8) & U8);
  }
  readIo(address) {
    if (address >= 0xc300 && address <= 0xc30f) return this.readTimer(address);
    if (address >= 0xc400 && address <= 0xc40f) return this.readDma(address);
    const handler = this.findIo(address);
    if (!handler) {
      this.unmappedReads += 1;
      return this.openBus;
    }
    return handler.readFn(address - handler.base, address) & U8;
  }
  peekIo(address) {
    if (address >= 0xc300 && address <= 0xc30f) return this.readTimer(address);
    if (address >= 0xc400 && address <= 0xc40f) return this.readDma(address);
    const handler = this.findIo(address);
    if (!handler) return this.openBus;
    if (handler.peekFn) return handler.peekFn(address - handler.base, address) & U8;
    return this.openBus;
  }
  writeIo(address, value) {
    if (address >= 0xc300 && address <= 0xc30f) {
      this.writeTimer(address, value);
      return;
    }
    if (address >= 0xc400 && address <= 0xc40f) {
      this.writeDma(address, value);
      return;
    }
    const handler = this.findIo(address);
    if (!handler) {
      this.unmappedWrites += 1;
      return;
    }
    handler.writeFn(address - handler.base, value, address);
  }
  readTimer(address) {
    const offset = address - 0xc300;
    if (offset === 0) return this.timer.counter & U8;
    if (offset === 1) return (this.timer.counter >> 8) & U8;
    if (offset === 2) return this.timer.reload & U8;
    if (offset === 3) return (this.timer.reload >> 8) & U8;
    if (offset === 4) {
      let status = 0;
      if (this.timer.enabled) status |= 1;
      if (this.timer.irqPending) status |= 2;
      return status;
    }
    return 0;
  }
  writeTimer(address, value) {
    const offset = address - 0xc300;
    if (offset === 0) {
      this.timer.reload = (this.timer.reload & 0xff00) | value;
      this.timer.counter = this.timer.reload;
    } else if (offset === 1) {
      this.timer.reload = (this.timer.reload & 0x00ff) | (value << 8);
      this.timer.counter = this.timer.reload;
    } else if (offset === 2) {
      this.timer.reload = (this.timer.reload & 0xff00) | value;
    } else if (offset === 3) {
      this.timer.reload = (this.timer.reload & 0x00ff) | (value << 8);
    } else if (offset === 4) {
      this.timer.enabled = (value & 1) !== 0;
      if ((value & 2) !== 0) this.timer.irqPending = false;
      if ((value & 4) !== 0) this.timer.counter = this.timer.reload;
    }
  }
  readDma(address) {
    const offset = address - 0xc400;
    if (offset === 0) return this.dma.source & U8;
    if (offset === 1) return (this.dma.source >> 8) & U8;
    if (offset === 2) return this.dma.dest & U8;
    if (offset === 3) return (this.dma.dest >> 8) & U8;
    if (offset === 4) return this.dma.length & U8;
    if (offset === 5) return (this.dma.length >> 8) & U8;
    if (offset === 6) return this.dma.active ? 1 : 0;
    if (offset === 7) return this.dma.remaining & U8;
    if (offset === 8) return (this.dma.remaining >> 8) & U8;
    return 0;
  }
  writeDma(address, value) {
    const offset = address - 0xc400;
    if (offset === 0) this.dma.source = (this.dma.source & 0xff00) | value;
    else if (offset === 1) this.dma.source = (this.dma.source & 0x00ff) | (value << 8);
    else if (offset === 2) this.dma.dest = (this.dma.dest & 0xff00) | value;
    else if (offset === 3) this.dma.dest = (this.dma.dest & 0x00ff) | (value << 8);
    else if (offset === 4) this.dma.length = (this.dma.length & 0xff00) | value;
    else if (offset === 5) this.dma.length = (this.dma.length & 0x00ff) | (value << 8);
    else if (offset === 6 && (value & 1) !== 0) this.startDma();
  }
  startDma() {
    if (this.dma.length === 0) return 0;
    this.dma.active = true;
    this.dma.remaining = this.dma.length;
    let copied = 0;
    while (this.dma.remaining > 0) {
      const byte = this.peek((this.dma.source + copied) & U16);
      const target = (this.dma.dest + copied) & U16;
      if (target <= RAM_END) this.ram[target] = byte;
      else this.write(target, byte);
      copied += 1;
      this.dma.remaining -= 1;
    }
    this.dma.active = false;
    this.dma.stall = copied * 2;
    return copied;
  }
  consumeDmaStall() {
    const stall = this.dma.stall;
    this.dma.stall = 0;
    return stall;
  }
  tick(cycles) {
    this.cycle += cycles;
    if (!this.timer.enabled) return false;
    this.timer.divider += cycles;
    let fired = false;
    while (this.timer.divider >= 16) {
      this.timer.divider -= 16;
      if (this.timer.counter === 0) {
        this.timer.counter = this.timer.reload;
        this.timer.irqPending = true;
        fired = true;
      } else {
        this.timer.counter -= 1;
      }
    }
    return fired;
  }
  loadRam(address, bytes) {
    for (let i = 0; i < bytes.length; i += 1) {
      const addr = (address + i) & U16;
      if (addr <= RAM_END) this.ram[addr] = bytes[i];
      else this.write(addr, bytes[i]);
    }
  }
  copyBlock(source, dest, length) {
    const snapshot = new Uint8Array(length);
    for (let i = 0; i < length; i += 1) snapshot[i] = this.peek((source + i) & U16);
    for (let i = 0; i < length; i += 1) this.write((dest + i) & U16, snapshot[i]);
    return length;
  }
  fillBlock(address, length, value) {
    for (let i = 0; i < length; i += 1) this.write((address + i) & U16, value);
    return length;
  }
  searchBytes(pattern, start = 0, end = 0xffff) {
    const hits = [];
    if (pattern.length === 0) return hits;
    for (let addr = start; addr + pattern.length - 1 <= end; addr += 1) {
      let matched = true;
      for (let i = 0; i < pattern.length; i += 1) {
        if (this.peek(addr + i) !== pattern[i]) {
          matched = false;
          break;
        }
      }
      if (matched) hits.push(addr);
    }
    return hits;
  }
  hexDump(start, length, bytesPerRow = 16) {
    const lines = [];
    for (let row = 0; row < length; row += bytesPerRow) {
      const addr = (start + row) & U16;
      const chunk = [];
      for (let i = 0; i < bytesPerRow && row + i < length; i += 1) {
        chunk.push(this.peek((addr + i) & U16));
      }
      const hexPart = chunk.map((b) => hex8(b)).join(" ").padEnd(bytesPerRow * 3 - 1, " ");
      lines.push(`${hex16(addr)}  ${hexPart}  |${bytesToAscii(chunk)}|`);
    }
    return lines.join("\n");
  }
  regionOf(address) {
    const addr = address & U16;
    if (addr < 0x0100) return "zero-page";
    if (addr < 0x0200) return "stack";
    if (addr <= RAM_END) return "ram";
    if (addr < 0xc100) return "video-io";
    if (addr < 0xc200) return "audio-io";
    if (addr < 0xc300) return "input-io";
    if (addr < 0xc400) return "timer-io";
    if (addr < 0xc500) return "dma-io";
    if (addr <= IO_END) return "io";
    if (addr >= 0xfffa) return "vectors";
    return "cartridge";
  }
  snapshot() {
    return {
      ram: Uint8Array.from(this.ram),
      openBus: this.openBus,
      cycle: this.cycle,
      timer: { ...this.timer },
      dma: { ...this.dma },
      unmappedReads: this.unmappedReads,
      unmappedWrites: this.unmappedWrites,
    };
  }
  restore(state) {
    this.ram.set(state.ram.subarray(0, RAM_SIZE));
    this.openBus = state.openBus & U8;
    this.cycle = state.cycle;
    Object.assign(this.timer, state.timer);
    Object.assign(this.dma, state.dma);
    this.unmappedReads = state.unmappedReads || 0;
    this.unmappedWrites = state.unmappedWrites || 0;
  }
}
export class MirroredRam {
  constructor(size, mirrors) {
    this.data = new Uint8Array(size);
    this.size = size;
    this.mirrors = mirrors;
  }
  read(address) {
    return this.data[address % this.size];
  }
  write(address, value) {
    this.data[address % this.size] = value & U8;
  }
  clear() {
    this.data.fill(0);
  }
}
export class BankedMemory {
  constructor(bankSize, bankCount) {
    this.bankSize = bankSize;
    this.banks = [];
    for (let i = 0; i < bankCount; i += 1) this.banks.push(new Uint8Array(bankSize));
    this.selected = 0;
  }
  select(bank) {
    this.selected = ((bank % this.banks.length) + this.banks.length) % this.banks.length;
    return this.selected;
  }
  read(offset) {
    return this.banks[this.selected][offset % this.bankSize];
  }
  write(offset, value) {
    this.banks[this.selected][offset % this.bankSize] = value & U8;
  }
  loadBank(bank, bytes) {
    const target = this.banks[((bank % this.banks.length) + this.banks.length) % this.banks.length];
    target.set(bytes.subarray(0, this.bankSize));
  }
}
