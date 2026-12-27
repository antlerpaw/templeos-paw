import { clamp, decodeU16BE, decodeU32BE, encodeU16BE, encodeU32BE, hexAddr } from "./util.mjs";
export const ADDR = Object.freeze({
  bios: 0x00000000,
  smpc: 0x00100000,
  workRamLow: 0x00200000,
  cdBlock: 0x05800000,
  scspRam: 0x05a00000,
  scspRegs: 0x05b00000,
  vdp1Vram: 0x05c00000,
  vdp1Fb: 0x05c80000,
  vdp1Regs: 0x05d00000,
  vdp2Vram: 0x05e00000,
  vdp2Cram: 0x05f00000,
  vdp2Regs: 0x05f80000,
  scuRegs: 0x05fe0000,
  workRamHigh: 0x06000000,
  cartridge: 0x02000000,
});
export function normalizeAddress(address) {
  let a = address >>> 0;
  if (a >= 0x40000000 && a < 0x60000000) a -= 0x40000000;
  if (a >= 0x20000000 && a < 0x40000000) a -= 0x20000000;
  if (a >= 0xa0000000 && a < 0xc0000000) a -= 0xa0000000;
  if (a >= 0x80000000 && a < 0xa0000000) a -= 0x80000000;
  return a >>> 0;
}
export class MemoryRegion {
  constructor(name, base, size, options = {}) {
    this.name = name;
    this.base = normalizeAddress(base);
    this.size = size;
    this.data = options.data ? Uint8Array.from(options.data) : new Uint8Array(size);
    if (this.data.length !== size) {
      const resized = new Uint8Array(size);
      resized.set(this.data.subarray(0, Math.min(size, this.data.length)));
      this.data = resized;
    }
    this.readOnly = Boolean(options.readOnly);
    this.mirrorMask = options.mirrorMask ?? null;
    this.onRead = options.onRead ?? null;
    this.onWrite = options.onWrite ?? null;
    this.readCount = 0;
    this.writeCount = 0;
  }
  contains(address) {
    const a = normalizeAddress(address);
    if (this.mirrorMask !== null) {
      return (a & ~this.mirrorMask) === (this.base & ~this.mirrorMask);
    }
    return a >= this.base && a < this.base + this.size;
  }
  offset(address) {
    const a = normalizeAddress(address);
    if (this.mirrorMask !== null) return (a - this.base) & this.mirrorMask;
    return a - this.base;
  }
  read8(address) {
    this.readCount++;
    const off = this.offset(address) % this.size;
    if (this.onRead) return this.onRead(off, 1, address) & 0xff;
    return this.data[off];
  }
  read16(address) {
    this.readCount++;
    const off = this.offset(address) % this.size;
    if (this.onRead) return this.onRead(off, 2, address) & 0xffff;
    return decodeU16BE(this.data, off);
  }
  read32(address) {
    this.readCount++;
    const off = this.offset(address) % this.size;
    if (this.onRead) return this.onRead(off, 4, address) >>> 0;
    return decodeU32BE(this.data, off);
  }
  write8(address, value) {
    this.writeCount++;
    if (this.readOnly) return false;
    const off = this.offset(address) % this.size;
    if (this.onWrite) return this.onWrite(off, value & 0xff, 1, address) !== false;
    this.data[off] = value & 0xff;
    return true;
  }
  write16(address, value) {
    this.writeCount++;
    if (this.readOnly) return false;
    const off = this.offset(address) % this.size;
    if (this.onWrite) return this.onWrite(off, value & 0xffff, 2, address) !== false;
    encodeU16BE(this.data, off, value & 0xffff);
    return true;
  }
  write32(address, value) {
    this.writeCount++;
    if (this.readOnly) return false;
    const off = this.offset(address) % this.size;
    if (this.onWrite) return this.onWrite(off, value >>> 0, 4, address) !== false;
    encodeU32BE(this.data, off, value >>> 0);
    return true;
  }
  load(offset, bytes) {
    const start = clamp(offset, 0, this.size);
    const count = Math.min(bytes.length, this.size - start);
    this.data.set(bytes.subarray(0, count), start);
    return count;
  }
  clear(value = 0) {
    this.data.fill(value & 0xff);
  }
  snapshot() {
    return Uint8Array.from(this.data);
  }
  restore(bytes) {
    this.data.fill(0);
    this.data.set(bytes.subarray(0, Math.min(bytes.length, this.size)));
  }
}
export class InterruptController {
  constructor() {
    this.pending = new Map();
    this.mask = 0;
    this.handlers = new Map();
    this.raisedCount = 0;
    this.acknowledgedCount = 0;
  }
  raise(vector, level, source = "unknown") {
    const existing = this.pending.get(vector);
    if (!existing || level > existing.level) {
      this.pending.set(vector, { vector, level, source, sequence: this.raisedCount });
    }
    this.raisedCount++;
  }
  clear(vector) {
    return this.pending.delete(vector);
  }
  clearSource(source) {
    let removed = 0;
    for (const [vector, entry] of this.pending) {
      if (entry.source === source) {
        this.pending.delete(vector);
        removed++;
      }
    }
    return removed;
  }
  setMask(mask) {
    this.mask = mask & 0xffff;
  }
  highest(cpuMaskLevel = 0) {
    let best = null;
    for (const entry of this.pending.values()) {
      if (entry.level <= cpuMaskLevel) continue;
      if (this.mask & (1 << (entry.level & 15))) continue;
      if (!best || entry.level > best.level) best = entry;
      else if (entry.level === best.level && entry.sequence < best.sequence) best = entry;
    }
    return best;
  }
  acknowledge(cpuMaskLevel = 0) {
    const entry = this.highest(cpuMaskLevel);
    if (!entry) return null;
    this.pending.delete(entry.vector);
    this.acknowledgedCount++;
    return entry;
  }
  hasPending(cpuMaskLevel = 0) {
    return this.highest(cpuMaskLevel) !== null;
  }
  list() {
    return [...this.pending.values()].sort((a, b) => b.level - a.level || a.sequence - b.sequence);
  }
  reset() {
    this.pending.clear();
    this.mask = 0;
    this.raisedCount = 0;
    this.acknowledgedCount = 0;
  }
  serialize() {
    return {
      pending: this.list(),
      mask: this.mask,
      raisedCount: this.raisedCount,
      acknowledgedCount: this.acknowledgedCount,
    };
  }
  deserialize(state) {
    this.pending.clear();
    for (const entry of state.pending ?? []) this.pending.set(entry.vector, { ...entry });
    this.mask = state.mask ?? 0;
    this.raisedCount = state.raisedCount ?? 0;
    this.acknowledgedCount = state.acknowledgedCount ?? 0;
  }
}
export const IRQ = Object.freeze({
  vblankIn: { vector: 0x40, level: 15, source: "vdp2" },
  vblankOut: { vector: 0x41, level: 14, source: "vdp2" },
  hblankIn: { vector: 0x42, level: 13, source: "vdp2" },
  timer0: { vector: 0x43, level: 12, source: "scu" },
  timer1: { vector: 0x44, level: 11, source: "scu" },
  dmaEnd: { vector: 0x45, level: 10, source: "scu-dma" },
  soundRequest: { vector: 0x46, level: 9, source: "scsp" },
  pad: { vector: 0x47, level: 8, source: "smpc" },
  cdBlock: { vector: 0x48, level: 7, source: "cd" },
  spriteDrawEnd: { vector: 0x49, level: 6, source: "vdp1" },
  frt: { vector: 0x4a, level: 5, source: "frt" },
  wdt: { vector: 0x4b, level: 4, source: "wdt" },
});
export class DmaChannel {
  constructor(index, bus) {
    this.index = index;
    this.bus = bus;
    this.source = 0;
    this.destination = 0;
    this.length = 0;
    this.sourceStep = 1;
    this.destinationStep = 1;
    this.unit = 4;
    this.enabled = false;
    this.active = false;
    this.indirect = false;
    this.onComplete = null;
    this.transferredTotal = 0;
    this.remaining = 0;
    this.currentSource = 0;
    this.currentDestination = 0;
  }
  configure(config) {
    if (config.source !== undefined) this.source = config.source >>> 0;
    if (config.destination !== undefined) this.destination = config.destination >>> 0;
    if (config.length !== undefined) this.length = config.length >>> 0;
    if (config.unit !== undefined) this.unit = [1, 2, 4].includes(config.unit) ? config.unit : 4;
    if (config.sourceStep !== undefined) this.sourceStep = Math.sign(config.sourceStep);
    if (config.destinationStep !== undefined) this.destinationStep = Math.sign(config.destinationStep);
    if (config.indirect !== undefined) this.indirect = Boolean(config.indirect);
    if (config.onComplete !== undefined) this.onComplete = config.onComplete;
    return this;
  }
  start() {
    if (this.length === 0) return 0;
    this.enabled = true;
    this.active = true;
    this.remaining = this.length;
    this.currentSource = this.source;
    this.currentDestination = this.destination;
    return this.run(this.length);
  }
  startChunked() {
    if (this.length === 0) return false;
    this.enabled = true;
    this.active = true;
    this.remaining = this.length;
    this.currentSource = this.source;
    this.currentDestination = this.destination;
    return true;
  }
  transferUnit() {
    if (this.unit === 1) {
      const value = this.bus.read8(this.currentSource);
      this.bus.write8(this.currentDestination, value);
    } else if (this.unit === 2) {
      const value = this.bus.read16(this.currentSource & ~1);
      this.bus.write16(this.currentDestination & ~1, value);
    } else {
      const value = this.bus.read32(this.currentSource & ~3);
      this.bus.write32(this.currentDestination & ~3, value);
    }
    this.currentSource = (this.currentSource + this.sourceStep * this.unit) >>> 0;
    this.currentDestination = (this.currentDestination + this.destinationStep * this.unit) >>> 0;
    this.remaining -= this.unit;
    this.transferredTotal += this.unit;
  }
  run(maxBytes = Infinity) {
    if (!this.active) return 0;
    let moved = 0;
    while (this.remaining > 0 && moved < maxBytes) {
      if (this.indirect && this.remaining === this.length) {
        this.currentDestination = this.bus.read32(this.currentDestination & ~3);
      }
      this.transferUnit();
      moved += this.unit;
    }
    if (this.remaining <= 0) {
      this.active = false;
      this.enabled = false;
      if (this.onComplete) this.onComplete(this);
    }
    return moved;
  }
  fill(destination, length, value, unit = 2) {
    this.configure({ source: destination, destination, length, unit, sourceStep: 0, destinationStep: 1 });
    this.active = true;
    this.remaining = length;
    this.currentDestination = destination;
    let moved = 0;
    while (this.remaining > 0) {
      if (unit === 1) this.bus.write8(this.currentDestination, value);
      else if (unit === 2) this.bus.write16(this.currentDestination & ~1, value);
      else this.bus.write32(this.currentDestination & ~3, value);
      this.currentDestination = (this.currentDestination + unit) >>> 0;
      this.remaining -= unit;
      moved += unit;
      this.transferredTotal += unit;
    }
    this.active = false;
    return moved;
  }
  stop() {
    this.active = false;
    this.enabled = false;
  }
  serialize() {
    return {
      source: this.source,
      destination: this.destination,
      length: this.length,
      sourceStep: this.sourceStep,
      destinationStep: this.destinationStep,
      unit: this.unit,
      enabled: this.enabled,
      active: this.active,
      indirect: this.indirect,
      transferredTotal: this.transferredTotal,
      remaining: this.remaining,
      currentSource: this.currentSource,
      currentDestination: this.currentDestination,
    };
  }
  deserialize(state) {
    Object.assign(this, state);
    this.onComplete = null;
  }
}
export class DmaController {
  constructor(bus, channelCount = 3) {
    this.bus = bus;
    this.channels = [];
    for (let i = 0; i < channelCount; i++) this.channels.push(new DmaChannel(i, bus));
    this.registers = new Uint32Array(channelCount * 4 + 4);
  }
  channel(index) {
    if (index < 0 || index >= this.channels.length) throw new RangeError(`dma channel ${index}`);
    return this.channels[index];
  }
  transfer(index, source, destination, length, options = {}) {
    const ch = this.channel(index);
    ch.configure({ source, destination, length, ...options });
    return ch.start();
  }
  tick(bytesPerChannel = 64) {
    let moved = 0;
    for (const ch of this.channels) moved += ch.run(bytesPerChannel);
    return moved;
  }
  anyActive() {
    return this.channels.some((ch) => ch.active);
  }
  readRegister(offset) {
    const index = (offset >>> 2) & 15;
    if (index < this.channels.length * 4) {
      const ch = this.channels[index >> 2];
      const field = index & 3;
      if (field === 0) return ch.source;
      if (field === 1) return ch.destination;
      if (field === 2) return ch.length;
      return (ch.active ? 1 : 0) | (ch.unit << 4) | ((ch.sourceStep + 1) << 8) | ((ch.destinationStep + 1) << 10);
    }
    return this.registers[index] ?? 0;
  }
  writeRegister(offset, value) {
    const index = (offset >>> 2) & 15;
    this.registers[index] = value >>> 0;
    if (index >= this.channels.length * 4) return;
    const ch = this.channels[index >> 2];
    const field = index & 3;
    if (field === 0) ch.source = value >>> 0;
    else if (field === 1) ch.destination = value >>> 0;
    else if (field === 2) ch.length = value >>> 0;
    else {
      ch.unit = [1, 2, 4][(value >>> 4) & 3] ?? 4;
      ch.sourceStep = ((value >>> 8) & 3) - 1;
      ch.destinationStep = ((value >>> 10) & 3) - 1;
      ch.indirect = Boolean(value & 0x1000);
      if (value & 1) ch.startChunked();
      if (value & 2) ch.stop();
    }
  }
  serialize() {
    return { channels: this.channels.map((ch) => ch.serialize()), registers: [...this.registers] };
  }
  deserialize(state) {
    state.channels.forEach((entry, i) => this.channels[i].deserialize(entry));
    this.registers.set(state.registers ?? []);
  }
}
export class Timer {
  constructor(name, bits = 16) {
    this.name = name;
    this.bits = bits;
    this.mask = bits >= 32 ? 0xffffffff : (1 << bits) - 1;
    this.counter = 0;
    this.compareA = 0xffff & this.mask;
    this.compareB = 0xffff & this.mask;
    this.prescaler = 1;
    this.prescaleAccumulator = 0;
    this.enabled = false;
    this.onCompareA = null;
    this.onCompareB = null;
    this.onOverflow = null;
    this.flags = 0;
    this.inputCapture = 0;
  }
  configure(config) {
    if (config.compareA !== undefined) this.compareA = config.compareA & this.mask;
    if (config.compareB !== undefined) this.compareB = config.compareB & this.mask;
    if (config.prescaler !== undefined) this.prescaler = Math.max(1, config.prescaler | 0);
    if (config.enabled !== undefined) this.enabled = Boolean(config.enabled);
    return this;
  }
  start() {
    this.enabled = true;
  }
  stop() {
    this.enabled = false;
  }
  resetCounter() {
    this.counter = 0;
    this.prescaleAccumulator = 0;
  }
  capture() {
    this.inputCapture = this.counter;
    return this.inputCapture;
  }
  tick(cycles = 1) {
    if (!this.enabled) return 0;
    let events = 0;
    this.prescaleAccumulator += cycles;
    while (this.prescaleAccumulator >= this.prescaler) {
      this.prescaleAccumulator -= this.prescaler;
      this.counter = (this.counter + 1) & this.mask;
      if (this.counter === 0) {
        this.flags |= 4;
        events++;
        if (this.onOverflow) this.onOverflow(this);
      }
      if (this.counter === this.compareA) {
        this.flags |= 1;
        events++;
        if (this.onCompareA) this.onCompareA(this);
      }
      if (this.counter === this.compareB) {
        this.flags |= 2;
        events++;
        if (this.onCompareB) this.onCompareB(this);
      }
    }
    return events;
  }
  readRegister(offset) {
    switch (offset & 0x0f) {
      case 0: return this.counter;
      case 2: return this.compareA;
      case 4: return this.compareB;
      case 6: return this.flags;
      case 8: return this.prescaler;
      case 10: return this.enabled ? 1 : 0;
      case 12: return this.inputCapture;
      default: return 0;
    }
  }
  writeRegister(offset, value) {
    switch (offset & 0x0f) {
      case 0: this.counter = value & this.mask; break;
      case 2: this.compareA = value & this.mask; break;
      case 4: this.compareB = value & this.mask; break;
      case 6: this.flags &= value; break;
      case 8: this.prescaler = Math.max(1, value | 0); break;
      case 10: this.enabled = Boolean(value & 1); break;
      case 12: this.capture(); break;
      default: break;
    }
  }
  serialize() {
    return {
      counter: this.counter,
      compareA: this.compareA,
      compareB: this.compareB,
      prescaler: this.prescaler,
      prescaleAccumulator: this.prescaleAccumulator,
      enabled: this.enabled,
      flags: this.flags,
      inputCapture: this.inputCapture,
    };
  }
  deserialize(state) {
    Object.assign(this, state);
    this.onCompareA = null;
    this.onCompareB = null;
    this.onOverflow = null;
  }
}
export const PAD_BUTTONS = Object.freeze({
  a: 0x0001,
  b: 0x0002,
  c: 0x0004,
  x: 0x0008,
  y: 0x0010,
  z: 0x0020,
  l: 0x0040,
  r: 0x0080,
  start: 0x0100,
  up: 0x0200,
  down: 0x0400,
  left: 0x0800,
  right: 0x1000,
});
export class Pad {
  constructor(port = 0) {
    this.port = port;
    this.buttons = 0;
    this.previousButtons = 0;
    this.analogX = 128;
    this.analogY = 128;
    this.analogL = 0;
    this.analogR = 0;
    this.connected = true;
    this.type = "digital";
    this.pressedEdge = 0;
    this.releasedEdge = 0;
  }
  setButtons(mask) {
    this.previousButtons = this.buttons;
    this.buttons = mask & 0x1fff;
    this.pressedEdge |= this.buttons & ~this.previousButtons;
    this.releasedEdge |= this.previousButtons & ~this.buttons;
    return this.buttons;
  }
  press(name) {
    const bit = PAD_BUTTONS[name];
    if (bit === undefined) throw new RangeError(`unknown pad button ${name}`);
    return this.setButtons(this.buttons | bit);
  }
  release(name) {
    const bit = PAD_BUTTONS[name];
    if (bit === undefined) throw new RangeError(`unknown pad button ${name}`);
    return this.setButtons(this.buttons & ~bit);
  }
  isDown(name) {
    return Boolean(this.buttons & PAD_BUTTONS[name]);
  }
  wasPressed(name) {
    return Boolean(this.pressedEdge & PAD_BUTTONS[name]);
  }
  wasReleased(name) {
    return Boolean(this.releasedEdge & PAD_BUTTONS[name]);
  }
  setAnalog(x, y, l = this.analogL, r = this.analogR) {
    this.analogX = clamp(Math.round(x), 0, 255);
    this.analogY = clamp(Math.round(y), 0, 255);
    this.analogL = clamp(Math.round(l), 0, 255);
    this.analogR = clamp(Math.round(r), 0, 255);
    this.type = "analog";
  }
  directionVector() {
    let x = 0;
    let y = 0;
    if (this.isDown("left")) x -= 1;
    if (this.isDown("right")) x += 1;
    if (this.isDown("up")) y -= 1;
    if (this.isDown("down")) y += 1;
    if (this.type === "analog") {
      x += (this.analogX - 128) / 128;
      y += (this.analogY - 128) / 128;
    }
    const length = Math.hypot(x, y);
    if (length > 1) {
      x /= length;
      y /= length;
    }
    return { x, y };
  }
  readByte(index) {
    if (!this.connected) return 0xff;
    const inverted = (~this.buttons) & 0x1fff;
    switch (index) {
      case 0: return this.type === "analog" ? 0x16 : 0x02;
      case 1: return (inverted >>> 8) & 0x1f;
      case 2: return inverted & 0xff;
      case 3: return this.analogX;
      case 4: return this.analogY;
      case 5: return this.analogL;
      case 6: return this.analogR;
      default: return 0xff;
    }
  }
  poll() {
    const out = [];
    const count = this.type === "analog" ? 7 : 3;
    for (let i = 0; i < count; i++) out.push(this.readByte(i));
    this.pressedEdge = 0;
    this.releasedEdge = 0;
    return Uint8Array.from(out);
  }
  serialize() {
    return {
      port: this.port,
      buttons: this.buttons,
      previousButtons: this.previousButtons,
      analogX: this.analogX,
      analogY: this.analogY,
      analogL: this.analogL,
      analogR: this.analogR,
      connected: this.connected,
      type: this.type,
    };
  }
  deserialize(state) {
    Object.assign(this, state);
    this.pressedEdge = 0;
    this.releasedEdge = 0;
  }
}
export class MemoryBus {
  constructor() {
    this.regions = [];
    this.regionByName = new Map();
    this.watchpoints = [];
    this.unmappedReads = 0;
    this.unmappedWrites = 0;
    this.lastUnmapped = null;
    this.accessLog = null;
  }
  addRegion(region) {
    this.regions.push(region);
    this.regionByName.set(region.name, region);
    this.regions.sort((a, b) => b.size - a.size);
    this.regions.sort((a, b) => a.base - b.base);
    return region;
  }
  createRegion(name, base, size, options) {
    return this.addRegion(new MemoryRegion(name, base, size, options));
  }
  region(name) {
    const found = this.regionByName.get(name);
    if (!found) throw new RangeError(`unknown memory region ${name}`);
    return found;
  }
  findRegion(address) {
    const a = normalizeAddress(address);
    let best = null;
    for (const region of this.regions) {
      if (!region.contains(a)) continue;
      if (!best || region.size < best.size) best = region;
    }
    return best;
  }
  addWatchpoint(address, size, callback, kind = "write") {
    const watch = { address: normalizeAddress(address), size, callback, kind };
    this.watchpoints.push(watch);
    return watch;
  }
  removeWatchpoint(watch) {
    const index = this.watchpoints.indexOf(watch);
    if (index >= 0) this.watchpoints.splice(index, 1);
    return index >= 0;
  }
  checkWatchpoints(address, size, value, kind) {
    const a = normalizeAddress(address);
    for (const watch of this.watchpoints) {
      if (watch.kind !== kind && watch.kind !== "any") continue;
      const overlaps = a < watch.address + watch.size && watch.address < a + size;
      if (overlaps) watch.callback({ address: a, size, value, kind });
    }
  }
  logAccess(kind, address, size, value) {
    if (this.accessLog) this.accessLog.push({ kind, address: normalizeAddress(address), size, value });
  }
  read8(address) {
    const region = this.findRegion(address);
    this.checkWatchpoints(address, 1, undefined, "read");
    if (!region) {
      this.unmappedReads++;
      this.lastUnmapped = normalizeAddress(address);
      return 0xff;
    }
    const value = region.read8(address);
    this.logAccess("read", address, 1, value);
    return value;
  }
  read16(address) {
    const region = this.findRegion(address);
    this.checkWatchpoints(address, 2, undefined, "read");
    if (!region) {
      this.unmappedReads++;
      this.lastUnmapped = normalizeAddress(address);
      return 0xffff;
    }
    const value = region.read16(address);
    this.logAccess("read", address, 2, value);
    return value;
  }
  read32(address) {
    const region = this.findRegion(address);
    this.checkWatchpoints(address, 4, undefined, "read");
    if (!region) {
      this.unmappedReads++;
      this.lastUnmapped = normalizeAddress(address);
      return 0xffffffff;
    }
    const value = region.read32(address);
    this.logAccess("read", address, 4, value);
    return value;
  }
  write8(address, value) {
    const region = this.findRegion(address);
    this.checkWatchpoints(address, 1, value & 0xff, "write");
    if (!region) {
      this.unmappedWrites++;
      this.lastUnmapped = normalizeAddress(address);
      return false;
    }
    const ok = region.write8(address, value);
    this.logAccess("write", address, 1, value & 0xff);
    return ok;
  }
  write16(address, value) {
    const region = this.findRegion(address);
    this.checkWatchpoints(address, 2, value & 0xffff, "write");
    if (!region) {
      this.unmappedWrites++;
      this.lastUnmapped = normalizeAddress(address);
      return false;
    }
    const ok = region.write16(address, value);
    this.logAccess("write", address, 2, value & 0xffff);
    return ok;
  }
  write32(address, value) {
    const region = this.findRegion(address);
    this.checkWatchpoints(address, 4, value >>> 0, "write");
    if (!region) {
      this.unmappedWrites++;
      this.lastUnmapped = normalizeAddress(address);
      return false;
    }
    const ok = region.write32(address, value);
    this.logAccess("write", address, 4, value >>> 0);
    return ok;
  }
  readBytes(address, length) {
    const out = new Uint8Array(length);
    for (let i = 0; i < length; i++) out[i] = this.read8((address + i) >>> 0);
    return out;
  }
  writeBytes(address, bytes) {
    for (let i = 0; i < bytes.length; i++) this.write8((address + i) >>> 0, bytes[i]);
    return bytes.length;
  }
  load(address, bytes) {
    const region = this.findRegion(address);
    if (!region) throw new RangeError(`load to unmapped address ${hexAddr(address)}`);
    return region.load(region.offset(address), bytes);
  }
  fill(address, length, value) {
    for (let i = 0; i < length; i++) this.write8((address + i) >>> 0, value);
    return length;
  }
  copy(source, destination, length) {
    const data = this.readBytes(source, length);
    return this.writeBytes(destination, data);
  }
  describe() {
    return this.regions.map((region) => ({
      name: region.name,
      base: region.base,
      size: region.size,
      readOnly: region.readOnly,
      reads: region.readCount,
      writes: region.writeCount,
    }));
  }
}
