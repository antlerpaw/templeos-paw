import { Memory, IO_REG, MEM } from "./memory.mjs";
import { Cpu, CPU_MODE } from "./cpu.mjs";
import { Ppu, SCREEN_WIDTH, SCREEN_HEIGHT } from "./ppu.mjs";
import { DmaController, Timers, InterruptController, Keypad, IRQ, KEY } from "./dma-timers.mjs";
import { SoundSystem } from "./sound.mjs";
import { Cartridge, parseCartridgeHeader, detectSaveType, makeCartridge } from "./cartridge.mjs";
import { disassembleArm, disassembleThumb } from "./asm.mjs";
export { Memory, IO_REG, MEM } from "./memory.mjs";
export { Cpu, CPU_MODE } from "./cpu.mjs";
export { Ppu, SCREEN_WIDTH, SCREEN_HEIGHT, bgr555ToArgb } from "./ppu.mjs";
export { DmaController, Timers, InterruptController, Keypad, IRQ, KEY } from "./dma-timers.mjs";
export { SoundSystem } from "./sound.mjs";
export { Cartridge, parseCartridgeHeader, detectSaveType, makeCartridge, FlashMemory, EepromMemory } from "./cartridge.mjs";
export { assembleArm, assembleThumb, disassembleArm, disassembleThumb } from "./asm.mjs";
export const GBA_CLOCK = 16777216;
export const CYCLES_PER_FRAME = 280896;
function bytesToBase64(bytes) {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes).toString("base64");
  }
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}
function base64ToBytes(text) {
  if (typeof Buffer !== "undefined") {
    return new Uint8Array(Buffer.from(text, "base64"));
  }
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}
export class Debugger {
  constructor(gba) {
    this.gba = gba;
    this.breakpoints = new Set();
    this.watchpoints = new Set();
    this.trace = [];
    this.traceLimit = 1024;
    this.enabled = true;
    this.lastHit = null;
  }
  addBreakpoint(address) {
    this.breakpoints.add(address >>> 0);
    return this.breakpoints.size;
  }
  removeBreakpoint(address) {
    return this.breakpoints.delete(address >>> 0);
  }
  clearBreakpoints() {
    this.breakpoints.clear();
  }
  addWatchpoint(address) {
    this.watchpoints.add(address >>> 0);
    return this.watchpoints.size;
  }
  removeWatchpoint(address) {
    return this.watchpoints.delete(address >>> 0);
  }
  shouldBreak(address) {
    if (!this.enabled) return false;
    return this.breakpoints.has(address >>> 0);
  }
  recordTrace(address, text) {
    this.trace.push({ address: address >>> 0, text });
    if (this.trace.length > this.traceLimit) {
      this.trace.splice(0, this.trace.length - this.traceLimit);
    }
  }
  step() {
    return this.gba.stepInstruction();
  }
  stepOver() {
    const cpu = this.gba.cpu;
    const pc = cpu.regs[15] >>> 0;
    const isCall = this.gba.isCallAt(pc);
    if (!isCall) {
      return this.step();
    }
    const returnAddress = pc + (cpu.isThumb() ? 4 : 4);
    let totalCycles = 0;
    let guard = 0;
    while (guard < 1000000) {
      totalCycles += this.gba.stepInstruction();
      guard++;
      if ((cpu.regs[15] >>> 0) === returnAddress) break;
      if (this.shouldBreak(cpu.regs[15])) break;
    }
    return totalCycles;
  }
  runUntilBreakpoint(maxInstructions = 1000000) {
    let executed = 0;
    let cycles = 0;
    while (executed < maxInstructions) {
      const pc = this.gba.cpu.regs[15] >>> 0;
      if (executed > 0 && this.shouldBreak(pc)) {
        this.lastHit = pc;
        return { hit: true, address: pc, executed, cycles };
      }
      cycles += this.gba.stepInstruction();
      executed++;
    }
    return { hit: false, address: this.gba.cpu.regs[15] >>> 0, executed, cycles };
  }
  disassembleAt(address, count = 1) {
    const results = [];
    let current = address >>> 0;
    for (let i = 0; i < count; i++) {
      if (this.gba.cpu.isThumb()) {
        const instr = this.gba.memory.read16(current);
        results.push({ address: current, text: disassembleThumb(instr, current), size: 2 });
        current += 2;
      } else {
        const instr = this.gba.memory.read32(current);
        results.push({ address: current, text: disassembleArm(instr, current), size: 4 });
        current += 4;
      }
    }
    return results;
  }
}
export class Gba {
  constructor() {
    this.memory = new Memory();
    this.cpu = new Cpu(this.memory);
    this.ppu = new Ppu(this.memory);
    this.interrupts = new InterruptController(this.memory);
    this.keypad = new Keypad(this.memory, this.interrupts);
    this.timers = new Timers(this.memory, this.interrupts);
    this.dma = new DmaController(this.memory, this.interrupts);
    this.sound = new SoundSystem(this.memory);
    this.cartridge = null;
    this.debugger = new Debugger(this);
    this.totalCycles = 0;
    this.halted = false;
    this.wireSubsystems();
    this.reset();
  }
  wireSubsystems() {
    this.memory.onIoWrite = (address, value, size) => {
      this.handleIoWrite(address, value, size);
    };
    this.memory.onIoRead = (address, size) => {
      return this.handleIoRead(address, size);
    };
    this.memory.onWrite = (address, value, size) => {
      if (this.debugger.watchpoints.has(address >>> 0)) {
        this.debugger.lastHit = address >>> 0;
      }
      void value;
      void size;
    };
    this.cpu.onSwi = (number, cpu, pc) => {
      return this.handleSwi(number, cpu, pc);
    };
    this.ppu.onVBlank = () => {
      const stat = this.memory.readIo16(IO_REG.DISPSTAT);
      if ((stat >> 3) & 1) this.interrupts.request(IRQ.VBLANK);
      this.dma.triggerVBlank();
      if (this.halted) {
        this.halted = false;
        this.cpu.halted = false;
      }
    };
    this.ppu.onHBlank = () => {
      const stat = this.memory.readIo16(IO_REG.DISPSTAT);
      if ((stat >> 4) & 1) this.interrupts.request(IRQ.HBLANK);
      this.dma.triggerHBlank();
    };
    this.ppu.onVCountMatch = () => {
      const stat = this.memory.readIo16(IO_REG.DISPSTAT);
      if ((stat >> 5) & 1) this.interrupts.request(IRQ.VCOUNT);
    };
    this.timers.onOverflow = (index) => {
      this.sound.onTimerOverflow(index);
    };
    this.sound.onFifoNeedsRefill = (address) => {
      this.dma.triggerFifo(address);
    };
  }
  reset() {
    this.memory.reset();
    this.cpu.reset();
    this.ppu.reset();
    this.sound.reset();
    this.keypad.state = 0x03ff;
    this.keypad.sync();
    this.totalCycles = 0;
    this.halted = false;
    this.cpu.regs[13] = 0x03007f00;
    this.cpu.regs[15] = 0x08000000;
    this.cpu.cpsr = 0x0000001f;
    this.memory.writeIo16Raw(IO_REG.DISPCNT, 0x0080);
    this.memory.writeIo16Raw(IO_REG.SOUNDBIAS, 0x0200);
    this.memory.writeIo16Raw(IO_REG.KEYINPUT, 0x03ff);
  }
  loadRom(data) {
    const bytes = data instanceof Uint8Array ? data : Uint8Array.from(data);
    this.cartridge = new Cartridge(bytes);
    this.memory.loadRom(bytes);
    this.memory.saveType = this.cartridge.saveInfo.type;
    if (this.cartridge.flash) {
      this.memory.flashHandler = this.cartridge.flash;
      this.memory.sram = this.cartridge.sram;
    } else {
      this.memory.flashHandler = null;
    }
    if (this.cartridge.eeprom) {
      this.memory.eepromHandler = this.cartridge.eeprom;
    } else {
      this.memory.eepromHandler = null;
    }
    if (!this.cartridge.flash) {
      this.memory.sram = this.cartridge.sram;
    }
    this.reset();
    this.memory.loadRom(bytes);
    return this.cartridge.header;
  }
  loadBios(data) {
    return this.memory.loadBios(data);
  }
  handleIoWrite(address, value, size) {
    const addr = address >>> 0;
    if (addr === IO_REG.IF) {
      const current = this.memory.readIo16(IO_REG.IF);
      const cleared = current & ~(value & 0x3fff);
      this.memory.writeIo16Raw(IO_REG.IF, cleared);
      return;
    }
    if (addr >= IO_REG.DMA0SAD && addr < IO_REG.DMA0SAD + 48) {
      this.dma.writeRegister(addr, value, size);
      return;
    }
    if (addr >= IO_REG.TM0CNT_L && addr < IO_REG.TM0CNT_L + 16) {
      this.timers.writeRegister(addr, value & 0xffff);
      if (size === 32) {
        this.timers.writeRegister(addr + 2, (value >>> 16) & 0xffff);
      }
      return;
    }
    if (addr >= 0x04000060 && addr < 0x040000b0) {
      if (size === 32) {
        this.sound.writeRegister(addr, value, 32);
        this.sound.writeRegister(addr + 2, (value >>> 16) & 0xffff, 16);
      } else {
        this.sound.writeRegister(addr, value, size);
      }
      return;
    }
    if (addr === IO_REG.KEYCNT) {
      this.keypad.checkInterrupt();
      return;
    }
    if (addr === IO_REG.DISPSTAT) {
      const current = this.memory.readIo16(IO_REG.DISPSTAT);
      const preserved = current & 0x0007;
      const next = (value & 0xff38) | preserved;
      this.memory.writeIo16Raw(IO_REG.DISPSTAT, next);
      this.ppu.updateDispstat();
      return;
    }
    if (addr === IO_REG.BG2X || addr === IO_REG.BG2Y || addr === IO_REG.BG3X || addr === IO_REG.BG3Y) {
      this.ppu.latchAffineRefs();
      return;
    }
    if (addr === IO_REG.HALTCNT) {
      if (value & 0x80) {
        this.cpu.stopped = true;
      } else {
        this.halted = true;
        this.cpu.halted = true;
      }
      return;
    }
  }
  handleIoRead(address, size) {
    const addr = address >>> 0;
    if (addr === IO_REG.KEYINPUT) {
      return this.keypad.state & 0x03ff;
    }
    if (addr === IO_REG.VCOUNT) {
      return this.ppu.scanline;
    }
    if (addr === IO_REG.DISPSTAT) {
      this.ppu.updateDispstat();
      return this.memory.readIo16(IO_REG.DISPSTAT);
    }
    if (addr >= IO_REG.TM0CNT_L && addr < IO_REG.TM0CNT_L + 16) {
      const value = this.timers.readRegister(addr);
      if (value !== null) return value;
    }
    if (addr >= 0x04000060 && addr < 0x040000b0) {
      const value = this.sound.readRegister(addr);
      if (value !== null) return value;
    }
    if (size === 32 && addr + 2 >= IO_REG.TM0CNT_L && addr + 2 < IO_REG.TM0CNT_L + 16) {
      const lo = this.memory.readIo16(addr);
      const hi = this.timers.readRegister(addr + 2);
      if (hi !== null) return (lo | (hi << 16)) >>> 0;
    }
    return null;
  }
  isCallAt(address) {
    if (this.cpu.isThumb()) {
      const instr = this.memory.read16(address);
      return (instr & 0xf800) === 0xf000;
    }
    const instr = this.memory.read32(address);
    return ((instr >>> 25) & 7) === 5 && ((instr >>> 24) & 1) === 1;
  }
  checkInterrupts() {
    if (this.interrupts.hasPending() && !this.cpu.flag("I")) {
      this.halted = false;
      this.cpu.halted = false;
      return this.cpu.raiseIrq();
    }
    if (this.halted && this.interrupts.ie() && this.interrupts.ifFlags()) {
      this.halted = false;
      this.cpu.halted = false;
    }
    return false;
  }
  stepInstruction() {
    if (this.checkInterrupts()) {
      this.advanceSubsystems(3);
      return 3;
    }
    const pc = this.cpu.regs[15] >>> 0;
    if (this.debugger.traceLimit > 0) {
      const text = this.cpu.isThumb()
        ? disassembleThumb(this.memory.read16(pc), pc)
        : disassembleArm(this.memory.read32(pc), pc);
      this.debugger.recordTrace(pc, text);
    }
    let cycles;
    if (this.cpu.halted || this.halted) {
      cycles = 1;
      this.cpu.cycles += 1;
    } else {
      cycles = this.cpu.step();
    }
    this.advanceSubsystems(cycles);
    return cycles;
  }
  advanceSubsystems(cycles) {
    this.totalCycles += cycles;
    this.ppu.step(cycles);
    this.timers.step(cycles);
    this.sound.step(cycles);
  }
  runCycles(targetCycles) {
    let elapsed = 0;
    let instructions = 0;
    while (elapsed < targetCycles) {
      const cycles = this.stepInstruction();
      elapsed += cycles;
      instructions++;
      if (instructions > targetCycles * 4 + 1000) break;
    }
    return { cycles: elapsed, instructions };
  }
  runFrame() {
    const startFrame = this.ppu.frameCount;
    let elapsed = 0;
    let instructions = 0;
    while (this.ppu.frameCount === startFrame && elapsed < CYCLES_PER_FRAME * 2) {
      const cycles = this.stepInstruction();
      elapsed += cycles;
      instructions++;
    }
    return { cycles: elapsed, instructions, frame: this.ppu.frameCount };
  }
  runInstructions(count) {
    let cycles = 0;
    for (let i = 0; i < count; i++) {
      cycles += this.stepInstruction();
    }
    return cycles;
  }
  framebuffer() {
    return this.ppu.framebuffer;
  }
  renderFrame() {
    return this.ppu.renderFrame();
  }
  setKey(bit, pressed) {
    this.keypad.setKey(bit, pressed);
  }
  setKeys(pressedMask) {
    this.keypad.setKeys(pressedMask);
  }
  handleSwi(number, cpu, pc) {
    const regs = cpu.regs;
    if (number === 0x00) {
      this.reset();
      if (this.cartridge) this.memory.loadRom(this.cartridge.rom);
      return true;
    }
    if (number === 0x01) {
      const flags = regs[0] & 0xff;
      if (flags & 0x01) this.memory.ewram.fill(0);
      if (flags & 0x02) this.memory.iwram.fill(0);
      if (flags & 0x04) this.memory.palette.fill(0);
      if (flags & 0x08) this.memory.vram.fill(0);
      if (flags & 0x10) this.memory.oam.fill(0);
      if (flags & 0x20) {
        this.sound.reset();
        this.memory.writeIo16Raw(IO_REG.SOUNDCNT_X, 0);
      }
      if (flags & 0x40) {
        for (let i = 0; i < 4; i++) {
          this.timers.timers[i].writeControl(0);
          this.timers.timers[i].counter = 0;
        }
      }
      if (flags & 0x80) {
        this.memory.writeIo16Raw(IO_REG.IE, 0);
        this.memory.writeIo16Raw(IO_REG.IF, 0);
        this.memory.writeIo16Raw(IO_REG.IME, 0);
      }
      return true;
    }
    if (number === 0x02 || number === 0x03) {
      this.halted = true;
      cpu.halted = true;
      if (number === 0x03) cpu.stopped = true;
      return true;
    }
    if (number === 0x04 || number === 0x05) {
      this.halted = true;
      cpu.halted = true;
      return true;
    }
    if (number === 0x06) {
      const numerator = regs[0] | 0;
      const denominator = regs[1] | 0;
      if (denominator === 0) {
        regs[0] = numerator >= 0 ? 0x7fffffff : 0x80000000;
        regs[1] = numerator >>> 0;
        regs[3] = 1;
      } else {
        const quotient = Math.trunc(numerator / denominator);
        const remainder = numerator - quotient * denominator;
        regs[0] = quotient >>> 0;
        regs[1] = remainder >>> 0;
        regs[3] = Math.abs(quotient) >>> 0;
      }
      return true;
    }
    if (number === 0x07) {
      const denominator = regs[0] | 0;
      const numerator = regs[1] | 0;
      if (denominator === 0) {
        regs[0] = numerator >= 0 ? 0x7fffffff : 0x80000000;
        regs[1] = numerator >>> 0;
        regs[3] = 1;
      } else {
        const quotient = Math.trunc(numerator / denominator);
        const remainder = numerator - quotient * denominator;
        regs[0] = quotient >>> 0;
        regs[1] = remainder >>> 0;
        regs[3] = Math.abs(quotient) >>> 0;
      }
      return true;
    }
    if (number === 0x08) {
      regs[0] = Math.floor(Math.sqrt(regs[0] >>> 0)) >>> 0;
      return true;
    }
    if (number === 0x09) {
      const value = (regs[0] << 16) >> 16;
      const angle = Math.atan(value / 16384);
      regs[0] = Math.round((angle / (2 * Math.PI)) * 65536) & 0xffff;
      return true;
    }
    if (number === 0x0a) {
      const x = (regs[0] << 16) >> 16;
      const y = (regs[1] << 16) >> 16;
      let angle = Math.atan2(y, x);
      if (angle < 0) angle += 2 * Math.PI;
      regs[0] = Math.round((angle / (2 * Math.PI)) * 65536) & 0xffff;
      return true;
    }
    if (number === 0x0b) {
      this.biosCpuSet(regs[0], regs[1], regs[2]);
      return true;
    }
    if (number === 0x0c) {
      this.biosCpuFastSet(regs[0], regs[1], regs[2]);
      return true;
    }
    if (number === 0x0d) {
      regs[0] = 0x0b9a187f;
      return true;
    }
    if (number === 0x0e) {
      this.biosBgAffineSet(regs[0], regs[1], regs[2]);
      return true;
    }
    if (number === 0x0f) {
      this.biosObjAffineSet(regs[0], regs[1], regs[2], regs[3]);
      return true;
    }
    if (number === 0x10) {
      this.biosBitUnPack(regs[0], regs[1], regs[2]);
      return true;
    }
    if (number === 0x11 || number === 0x12) {
      this.biosLz77UnComp(regs[0], regs[1]);
      return true;
    }
    if (number === 0x13) {
      this.biosHuffUnComp(regs[0], regs[1]);
      return true;
    }
    if (number === 0x14 || number === 0x15) {
      this.biosRlUnComp(regs[0], regs[1]);
      return true;
    }
    if (number === 0x16 || number === 0x17) {
      this.biosDiff8UnFilter(regs[0], regs[1]);
      return true;
    }
    if (number === 0x18) {
      this.biosDiff16UnFilter(regs[0], regs[1]);
      return true;
    }
    if (number === 0x19) {
      const bias = regs[0] ? 0x200 : 0;
      this.memory.writeIo16Raw(IO_REG.SOUNDBIAS, bias);
      this.sound.bias = bias;
      return true;
    }
    if (number >= 0x1a && number <= 0x29) {
      return true;
    }
    if (number === 0x2a) {
      regs[0] = this.biosMidiKey2Freq(regs[0], regs[1], regs[2]);
      return true;
    }
    void pc;
    return true;
  }
  biosCpuSet(source, dest, control) {
    const count = control & 0x1fffff;
    const fixedSource = ((control >> 24) & 1) === 1;
    const wordSize = ((control >> 26) & 1) === 1;
    if (wordSize) {
      const fixedValue = this.memory.read32(source);
      for (let i = 0; i < count; i++) {
        const value = fixedSource ? fixedValue : this.memory.read32(source + i * 4);
        this.memory.write32(dest + i * 4, value);
      }
    } else {
      const fixedValue = this.memory.read16(source);
      for (let i = 0; i < count; i++) {
        const value = fixedSource ? fixedValue : this.memory.read16(source + i * 2);
        this.memory.write16(dest + i * 2, value);
      }
    }
  }
  biosCpuFastSet(source, dest, control) {
    const count = (control & 0x1fffff) * 8;
    const fixedSource = ((control >> 24) & 1) === 1;
    const fixedValue = this.memory.read32(source);
    for (let i = 0; i < count; i++) {
      const value = fixedSource ? fixedValue : this.memory.read32(source + i * 4);
      this.memory.write32(dest + i * 4, value);
    }
  }
  biosBgAffineSet(source, dest, count) {
    for (let i = 0; i < count; i++) {
      const base = source + i * 20;
      const centerX = this.memory.read32(base) | 0;
      const centerY = this.memory.read32(base + 4) | 0;
      const screenX = (this.memory.read16(base + 8) << 16) >> 16;
      const screenY = (this.memory.read16(base + 10) << 16) >> 16;
      const scaleX = (this.memory.read16(base + 12) << 16) >> 16;
      const scaleY = (this.memory.read16(base + 14) << 16) >> 16;
      const angle = (this.memory.read16(base + 16) >> 8) & 0xff;
      const radians = (angle / 256) * 2 * Math.PI;
      const cos = Math.cos(radians);
      const sin = Math.sin(radians);
      const pa = Math.round((cos * 256 * 256) / (scaleX || 256));
      const pb = Math.round((-sin * 256 * 256) / (scaleX || 256));
      const pc = Math.round((sin * 256 * 256) / (scaleY || 256));
      const pd = Math.round((cos * 256 * 256) / (scaleY || 256));
      const out = dest + i * 16;
      this.memory.write16(out, pa & 0xffff);
      this.memory.write16(out + 2, pb & 0xffff);
      this.memory.write16(out + 4, pc & 0xffff);
      this.memory.write16(out + 6, pd & 0xffff);
      const refX = centerX - pa * screenX - pb * screenY;
      const refY = centerY - pc * screenX - pd * screenY;
      this.memory.write32(out + 8, refX >>> 0);
      this.memory.write32(out + 12, refY >>> 0);
    }
  }
  biosObjAffineSet(source, dest, count, stride) {
    for (let i = 0; i < count; i++) {
      const base = source + i * 8;
      const scaleX = (this.memory.read16(base) << 16) >> 16;
      const scaleY = (this.memory.read16(base + 2) << 16) >> 16;
      const angle = (this.memory.read16(base + 4) >> 8) & 0xff;
      const radians = (angle / 256) * 2 * Math.PI;
      const cos = Math.cos(radians);
      const sin = Math.sin(radians);
      const pa = Math.round((cos * 256 * 256) / (scaleX || 256));
      const pb = Math.round((-sin * 256 * 256) / (scaleX || 256));
      const pc = Math.round((sin * 256 * 256) / (scaleY || 256));
      const pd = Math.round((cos * 256 * 256) / (scaleY || 256));
      const out = dest + i * stride;
      this.memory.write16(out, pa & 0xffff);
      this.memory.write16(out + stride, pb & 0xffff);
      this.memory.write16(out + stride * 2, pc & 0xffff);
      this.memory.write16(out + stride * 3, pd & 0xffff);
    }
  }
  biosBitUnPack(source, dest, paramsAddress) {
    const sourceLength = this.memory.read16(paramsAddress);
    const sourceWidth = this.memory.read8(paramsAddress + 2);
    const destWidth = this.memory.read8(paramsAddress + 3);
    const offsetWord = this.memory.read32(paramsAddress + 4);
    const dataOffset = offsetWord & 0x7fffffff;
    const zeroFlag = ((offsetWord >>> 31) & 1) === 1;
    const sourceMask = (1 << sourceWidth) - 1;
    let destBitPosition = 0;
    let destWord = 0;
    let destOffset = 0;
    const totalSourceBits = sourceLength * 8;
    for (let bit = 0; bit < totalSourceBits; bit += sourceWidth) {
      const byteIndex = Math.floor(bit / 8);
      const bitInByte = bit % 8;
      const byte = this.memory.read8(source + byteIndex);
      let value = (byte >> bitInByte) & sourceMask;
      if (value !== 0 || zeroFlag) {
        value = (value + dataOffset) & ((1 << destWidth) - 1);
      }
      destWord |= value << destBitPosition;
      destBitPosition += destWidth;
      if (destBitPosition >= 32) {
        this.memory.write32(dest + destOffset, destWord >>> 0);
        destOffset += 4;
        destWord = 0;
        destBitPosition = 0;
      }
    }
    if (destBitPosition > 0) {
      this.memory.write32(dest + destOffset, destWord >>> 0);
    }
  }
  biosLz77UnComp(source, dest) {
    const header = this.memory.read32(source);
    const length = header >>> 8;
    let srcPos = source + 4;
    let dstPos = dest;
    const end = dest + length;
    while (dstPos < end) {
      const flags = this.memory.read8(srcPos);
      srcPos++;
      for (let bit = 7; bit >= 0 && dstPos < end; bit--) {
        if ((flags >> bit) & 1) {
          const byte1 = this.memory.read8(srcPos);
          const byte2 = this.memory.read8(srcPos + 1);
          srcPos += 2;
          const copyLength = (byte1 >> 4) + 3;
          const displacement = (((byte1 & 15) << 8) | byte2) + 1;
          for (let i = 0; i < copyLength && dstPos < end; i++) {
            const value = this.memory.read8(dstPos - displacement);
            this.memory.write8(dstPos, value);
            dstPos++;
          }
        } else {
          const value = this.memory.read8(srcPos);
          srcPos++;
          this.memory.write8(dstPos, value);
          dstPos++;
        }
      }
    }
    return length;
  }
  biosRlUnComp(source, dest) {
    const header = this.memory.read32(source);
    const length = header >>> 8;
    let srcPos = source + 4;
    let dstPos = dest;
    const end = dest + length;
    while (dstPos < end) {
      const flag = this.memory.read8(srcPos);
      srcPos++;
      if (flag & 0x80) {
        const count = (flag & 0x7f) + 3;
        const value = this.memory.read8(srcPos);
        srcPos++;
        for (let i = 0; i < count && dstPos < end; i++) {
          this.memory.write8(dstPos, value);
          dstPos++;
        }
      } else {
        const count = flag + 1;
        for (let i = 0; i < count && dstPos < end; i++) {
          const value = this.memory.read8(srcPos);
          srcPos++;
          this.memory.write8(dstPos, value);
          dstPos++;
        }
      }
    }
    return length;
  }
  biosHuffUnComp(source, dest) {
    const header = this.memory.read32(source);
    const length = header >>> 8;
    const bitSize = header & 15;
    const treeSize = this.memory.read8(source + 4);
    const treeStart = source + 5;
    let srcBitPos = (source + 5 + (treeSize + 1) * 2) * 8;
    let dstPos = dest;
    const end = dest + length;
    const readBit = () => {
      const byte = this.memory.read8(Math.floor(srcBitPos / 8));
      const bit = (byte >> (7 - (srcBitPos % 8))) & 1;
      srcBitPos++;
      return bit;
    };
    while (dstPos < end) {
      let nodeOffset = 0;
      let value = 0;
      let found = false;
      while (!found) {
        const node = this.memory.read8(treeStart + nodeOffset);
        const bit = readBit();
        const isLeaf = bit ? ((node >> 6) & 1) : ((node >> 7) & 1);
        const childOffset = (node & 0x3f) * 2 + 2 + bit;
        if (isLeaf) {
          value = this.memory.read8(treeStart + nodeOffset + childOffset);
          found = true;
        } else {
          nodeOffset = nodeOffset + childOffset;
        }
      }
      if (bitSize === 8) {
        this.memory.write8(dstPos, value);
        dstPos++;
      } else {
        const low = value & 15;
        let nodeOffset = 0;
        let highValue = 0;
        let foundHigh = false;
        while (!foundHigh) {
          const node = this.memory.read8(treeStart + nodeOffset);
          const bit = readBit();
          const isLeaf = bit ? ((node >> 6) & 1) : ((node >> 7) & 1);
          const childOffset = (node & 0x3f) * 2 + 2 + bit;
          if (isLeaf) {
            highValue = this.memory.read8(treeStart + nodeOffset + childOffset);
            foundHigh = true;
          } else {
            nodeOffset = nodeOffset + childOffset;
          }
        }
        this.memory.write8(dstPos, low | ((highValue & 15) << 4));
        dstPos++;
      }
    }
    return length;
  }
  biosDiff8UnFilter(source, dest) {
    const header = this.memory.read32(source);
    const length = header >>> 8;
    let value = this.memory.read8(source + 4);
    this.memory.write8(dest, value);
    for (let i = 1; i < length; i++) {
      value = (value + this.memory.read8(source + 4 + i)) & 0xff;
      this.memory.write8(dest + i, value);
    }
    return length;
  }
  biosDiff16UnFilter(source, dest) {
    const header = this.memory.read32(source);
    const length = header >>> 8;
    let value = this.memory.read16(source + 4);
    this.memory.write16(dest, value);
    for (let i = 2; i < length; i += 2) {
      value = (value + this.memory.read16(source + 4 + i)) & 0xffff;
      this.memory.write16(dest + i, value);
    }
    return length;
  }
  biosMidiKey2Freq(waveAddress, midiKey, fineAdjust) {
    void waveAddress;
    const frequency = 440 * Math.pow(2, (midiKey - 69) / 12 + fineAdjust / 256 / 12);
    if (frequency <= 0) return 0;
    const register = Math.round(2048 - 131072 / frequency);
    return Math.max(0, Math.min(2047, register));
  }
  serialize() {
    const regions = this.memory.snapshotRegions();
    const encodedRegions = {};
    for (const name of Object.keys(regions)) {
      encodedRegions[name] = bytesToBase64(regions[name]);
    }
    return {
      version: 1,
      totalCycles: this.totalCycles,
      cpu: this.cpu.snapshot(),
      ppu: {
        scanline: this.ppu.scanline,
        cycleInLine: this.ppu.cycleInLine,
        frameCount: this.ppu.frameCount,
      },
      timers: this.timers.snapshot(),
      dma: this.dma.snapshot(),
      sound: this.sound.snapshot(),
      keypad: this.keypad.snapshot(),
      regions: encodedRegions,
      cartridgeTitle: this.cartridge ? this.cartridge.title() : null,
    };
  }
  deserialize(state) {
    if (!state || state.version !== 1) return false;
    const regions = {};
    for (const name of Object.keys(state.regions || {})) {
      regions[name] = base64ToBytes(state.regions[name]);
    }
    this.memory.restoreRegions(regions);
    this.cpu.restore(state.cpu);
    this.ppu.restore({
      scanline: state.ppu.scanline,
      cycleInLine: state.ppu.cycleInLine,
      frameCount: state.ppu.frameCount,
    });
    this.timers.restore(state.timers);
    this.dma.restore(state.dma);
    this.sound.restore(state.sound);
    this.keypad.restore(state.keypad);
    this.totalCycles = state.totalCycles || 0;
    return true;
  }
  saveState() {
    return this.serialize();
  }
  loadState(state) {
    return this.deserialize(state);
  }
}
export function createGba(romData = null) {
  const gba = new Gba();
  if (romData) gba.loadRom(romData);
  return gba;
}
export { CPU_MODE as MODE };
