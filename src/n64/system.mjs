import {
  u32, clamp, bytesToBase64, base64ToBytes, RingBuffer,
} from "./util.mjs";
import {
  MemoryBus, RegisterBlock,
  RSP_REGS_BASE, RDP_REGS_BASE, MI_REGS_BASE, VI_REGS_BASE,
  AI_REGS_BASE, PI_REGS_BASE, RI_REGS_BASE, SI_REGS_BASE,
  PIF_RAM_BASE, CART_ROM_BASE,
} from "./memory.mjs";
import { Cpu } from "./cpu.mjs";
import { Rsp, SP_STATUS_HALT, SP_STATUS_INTR_BREAK } from "./rsp.mjs";
import { Rdp } from "./rdp.mjs";
import { disassemble } from "./asm.mjs";
export const MI_INTR_SP = 1 << 0;
export const MI_INTR_SI = 1 << 1;
export const MI_INTR_AI = 1 << 2;
export const MI_INTR_VI = 1 << 3;
export const MI_INTR_PI = 1 << 4;
export const MI_INTR_DP = 1 << 5;
export const BUTTON_A = 1 << 15;
export const BUTTON_B = 1 << 14;
export const BUTTON_Z = 1 << 13;
export const BUTTON_START = 1 << 12;
export const BUTTON_DPAD_UP = 1 << 11;
export const BUTTON_DPAD_DOWN = 1 << 10;
export const BUTTON_DPAD_LEFT = 1 << 9;
export const BUTTON_DPAD_RIGHT = 1 << 8;
export const BUTTON_L = 1 << 5;
export const BUTTON_R = 1 << 4;
export const BUTTON_C_UP = 1 << 3;
export const BUTTON_C_DOWN = 1 << 2;
export const BUTTON_C_LEFT = 1 << 1;
export const BUTTON_C_RIGHT = 1 << 0;
export const BUTTON_NAMES = {
  a: BUTTON_A, b: BUTTON_B, z: BUTTON_Z, start: BUTTON_START,
  dup: BUTTON_DPAD_UP, ddown: BUTTON_DPAD_DOWN,
  dleft: BUTTON_DPAD_LEFT, dright: BUTTON_DPAD_RIGHT,
  l: BUTTON_L, r: BUTTON_R, cup: BUTTON_C_UP,
  cdown: BUTTON_C_DOWN, cleft: BUTTON_C_LEFT, cright: BUTTON_C_RIGHT,
};
export class Controller {
  constructor() {
    this.buttons = 0;
    this.stickX = 0;
    this.stickY = 0;
    this.connected = true;
    this.pakType = 1;
    this.rumble = false;
  }
  setButton(name, pressed) {
    const bit = BUTTON_NAMES[String(name).toLowerCase()];
    if (bit === undefined) {
      throw new Error("unknown button: " + name);
    }
    if (pressed) {
      this.buttons |= bit;
    } else {
      this.buttons &= ~bit;
    }
  }
  press(name) {
    this.setButton(name, true);
  }
  release(name) {
    this.setButton(name, false);
  }
  isPressed(name) {
    const bit = BUTTON_NAMES[String(name).toLowerCase()];
    return (this.buttons & bit) !== 0;
  }
  setStick(x, y) {
    this.stickX = clamp(Math.round(x), -80, 80);
    this.stickY = clamp(Math.round(y), -80, 80);
  }
  pollBytes() {
    return [
      (this.buttons >>> 8) & 0xff,
      this.buttons & 0xff,
      this.stickX & 0xff,
      this.stickY & 0xff,
    ];
  }
  infoBytes() {
    return [0x05, 0x00, this.pakType];
  }
  snapshot() {
    return {
      buttons: this.buttons,
      stickX: this.stickX,
      stickY: this.stickY,
      connected: this.connected,
    };
  }
  restore(data) {
    this.buttons = data.buttons;
    this.stickX = data.stickX;
    this.stickY = data.stickY;
    this.connected = data.connected;
  }
}
export class VideoInterface {
  constructor(system) {
    this.system = system;
    this.control = 0;
    this.origin = 0;
    this.width = 320;
    this.vIntr = 2;
    this.vCurrent = 0;
    this.burst = 0;
    this.vSync = 525;
    this.hSync = 0;
    this.leap = 0;
    this.hStart = 0;
    this.vStart = 0;
    this.vBurst = 0;
    this.xScale = 0x200;
    this.yScale = 0x400;
    this.frameCount = 0;
    this.cyclesPerLine = 3000;
    this.cycleAccumulator = 0;
    this.onVBlank = null;
  }
  tick(cycles) {
    this.cycleAccumulator += cycles;
    while (this.cycleAccumulator >= this.cyclesPerLine) {
      this.cycleAccumulator -= this.cyclesPerLine;
      this.vCurrent += 1;
      if (this.vCurrent >= this.vSync) {
        this.vCurrent = 0;
        this.frameCount += 1;
        if (this.onVBlank) {
          this.onVBlank(this.frameCount);
        }
      }
      if (this.vCurrent === this.vIntr) {
        this.system.raiseMiInterrupt(MI_INTR_VI);
      }
    }
  }
  clearInterrupt() {
    this.system.clearMiInterrupt(MI_INTR_VI);
  }
  snapshot() {
    return {
      control: this.control,
      origin: this.origin,
      width: this.width,
      vIntr: this.vIntr,
      vCurrent: this.vCurrent,
      vSync: this.vSync,
      frameCount: this.frameCount,
    };
  }
  restore(data) {
    this.control = data.control;
    this.origin = data.origin;
    this.width = data.width;
    this.vIntr = data.vIntr;
    this.vCurrent = data.vCurrent;
    this.vSync = data.vSync;
    this.frameCount = data.frameCount;
  }
}
export class AudioInterface {
  constructor(system) {
    this.system = system;
    this.dramAddress = 0;
    this.length = 0;
    this.control = 0;
    this.status = 0;
    this.dacRate = 0;
    this.bitRate = 0;
    this.queue = [];
    this.samplesPlayed = 0;
    this.cycleAccumulator = 0;
    this.sampleRate = 44100;
  }
  queueBuffer(address, length) {
    const entry = { address: u32(address), length };
    this.queue.push(entry);
    this.status |= 0x40000000;
    if (this.queue.length >= 2) {
      this.status |= 0x80000000;
    }
    return entry;
  }
  readSamples(bus) {
    const samples = [];
    const entry = this.queue[0];
    if (!entry) {
      return samples;
    }
    for (let i = 0; i + 4 <= entry.length; i += 4) {
      const word = bus.read32(entry.address + i);
      const left = (word >>> 16) & 0xffff;
      const right = word & 0xffff;
      samples.push({
        left: left & 0x8000 ? left - 0x10000 : left,
        right: right & 0x8000 ? right - 0x10000 : right,
      });
    }
    return samples;
  }
  tick(cycles, cpuHz = 93750000) {
    if (this.queue.length === 0) {
      return;
    }
    const cyclesPerSample = cpuHz / this.sampleRate;
    this.cycleAccumulator += cycles;
    const entry = this.queue[0];
    const totalSamples = Math.floor(entry.length / 4);
    const played = Math.floor(this.cycleAccumulator / cyclesPerSample);
    if (played >= totalSamples) {
      this.cycleAccumulator = 0;
      this.samplesPlayed += totalSamples;
      this.queue.shift();
      this.status &= ~0x80000000;
      if (this.queue.length === 0) {
        this.status &= ~0x40000000;
      }
      this.system.raiseMiInterrupt(MI_INTR_AI);
    }
  }
  clearInterrupt() {
    this.system.clearMiInterrupt(MI_INTR_AI);
  }
  snapshot() {
    return {
      dramAddress: this.dramAddress,
      length: this.length,
      control: this.control,
      status: this.status,
      dacRate: this.dacRate,
      queue: this.queue.map((entry) => ({ ...entry })),
      samplesPlayed: this.samplesPlayed,
    };
  }
  restore(data) {
    this.dramAddress = data.dramAddress;
    this.length = data.length;
    this.control = data.control;
    this.status = data.status;
    this.dacRate = data.dacRate;
    this.queue = data.queue.map((entry) => ({ ...entry }));
    this.samplesPlayed = data.samplesPlayed;
  }
}
export class N64System {
  constructor(options = {}) {
    this.bus = new MemoryBus(options);
    this.cpu = new Cpu(this.bus);
    this.rsp = new Rsp(this.bus);
    this.rdp = new Rdp(options.width ?? 320, options.height ?? 240);
    this.controllers = [
      new Controller(), new Controller(),
      new Controller(), new Controller(),
    ];
    this.controllers[1].connected = false;
    this.controllers[2].connected = false;
    this.controllers[3].connected = false;
    this.vi = new VideoInterface(this);
    this.ai = new AudioInterface(this);
    this.miIntr = 0;
    this.miMask = 0;
    this.miMode = 0;
    this.piDramAddress = 0;
    this.piCartAddress = 0;
    this.piStatus = 0;
    this.siDramAddress = 0;
    this.siStatus = 0;
    this.spDramAddress = 0;
    this.spMemAddress = 0;
    this.cycles = 0;
    this.trace = new RingBuffer(512);
    this.setupMmio();
    this.rsp.onBreak = () => {
      if (this.rsp.status & SP_STATUS_INTR_BREAK) {
        this.raiseMiInterrupt(MI_INTR_SP);
      }
    };
  }
  setupMmio() {
    const sp = new RegisterBlock("SP", 16);
    sp.onRead(0, () => this.spMemAddress);
    sp.onWrite(0, (value) => { this.spMemAddress = value & 0x1fff; });
    sp.onRead(1, () => this.spDramAddress);
    sp.onWrite(1, (value) => { this.spDramAddress = value & 0xffffff; });
    sp.onWrite(2, (value) => {
      const length = (value & 0xfff) + 1;
      const count = ((value >>> 12) & 0xff) + 1;
      const skip = (value >>> 20) & 0xfff;
      for (let i = 0; i < count; i += 1) {
        this.bus.spDmaToRsp(
          this.spMemAddress + i * length,
          this.spDramAddress + i * (length + skip),
          length,
        );
      }
    });
    sp.onWrite(3, (value) => {
      const length = (value & 0xfff) + 1;
      const count = ((value >>> 12) & 0xff) + 1;
      const skip = (value >>> 20) & 0xfff;
      for (let i = 0; i < count; i += 1) {
        this.bus.spDmaFromRsp(
          this.spDramAddress + i * (length + skip),
          this.spMemAddress + i * length,
          length,
        );
      }
    });
    sp.onRead(4, () => this.rsp.status);
    sp.onWrite(4, (value) => { this.rsp.writeStatus(value); });
    sp.onRead(5, () => (this.rsp.halted ? 0 : 1));
    sp.onRead(7, () => this.rsp.readSemaphore());
    sp.onWrite(7, (value) => { this.rsp.writeSemaphore(value); });
    sp.onRead(8, () => this.rsp.pc);
    sp.onWrite(8, (value) => {
      this.rsp.pc = value & 0xfff;
      this.rsp.nextPc = (this.rsp.pc + 4) & 0xfff;
    });
    this.bus.mapMmio(RSP_REGS_BASE, sp);
    this.spRegs = sp;
    const dp = new RegisterBlock("DP", 8);
    dp.onRead(3, () => 0);
    this.bus.mapMmio(RDP_REGS_BASE, dp);
    this.dpRegs = dp;
    const mi = new RegisterBlock("MI", 4);
    mi.onRead(0, () => 0x02020102);
    mi.onRead(1, () => this.miMode);
    mi.onWrite(1, (value) => { this.miMode = value & 0x7f; });
    mi.onRead(2, () => this.miIntr);
    mi.onRead(3, () => this.miMask);
    mi.onWrite(3, (value) => { this.writeMiMask(value); });
    this.bus.mapMmio(MI_REGS_BASE, mi);
    this.miRegs = mi;
    const vi = new RegisterBlock("VI", 14);
    vi.onRead(0, () => this.vi.control);
    vi.onWrite(0, (value) => { this.vi.control = value; });
    vi.onRead(1, () => this.vi.origin);
    vi.onWrite(1, (value) => { this.vi.origin = value & 0xffffff; });
    vi.onRead(2, () => this.vi.width);
    vi.onWrite(2, (value) => { this.vi.width = value & 0xfff; });
    vi.onRead(3, () => this.vi.vIntr);
    vi.onWrite(3, (value) => { this.vi.vIntr = value & 0x3ff; });
    vi.onRead(4, () => this.vi.vCurrent);
    vi.onWrite(4, () => { this.vi.clearInterrupt(); });
    vi.onRead(6, () => this.vi.vSync);
    vi.onWrite(6, (value) => { this.vi.vSync = value & 0x3ff; });
    this.bus.mapMmio(VI_REGS_BASE, vi);
    this.viRegs = vi;
    const ai = new RegisterBlock("AI", 6);
    ai.onRead(0, () => this.ai.dramAddress);
    ai.onWrite(0, (value) => { this.ai.dramAddress = value & 0xffffff; });
    ai.onRead(1, () => this.ai.length);
    ai.onWrite(1, (value) => {
      this.ai.length = value & 0x3ffff;
      if (this.ai.length > 0) {
        this.ai.queueBuffer(this.ai.dramAddress, this.ai.length);
      }
    });
    ai.onRead(2, () => this.ai.control);
    ai.onWrite(2, (value) => { this.ai.control = value & 1; });
    ai.onRead(3, () => this.ai.status);
    ai.onWrite(3, () => { this.ai.clearInterrupt(); });
    ai.onWrite(4, (value) => {
      this.ai.dacRate = value & 0x3fff;
      if (this.ai.dacRate > 0) {
        this.ai.sampleRate = Math.round(48681812 / (this.ai.dacRate + 1));
      }
    });
    ai.onWrite(5, (value) => { this.ai.bitRate = value & 0xf; });
    this.bus.mapMmio(AI_REGS_BASE, ai);
    this.aiRegs = ai;
    const pi = new RegisterBlock("PI", 13);
    pi.onRead(0, () => this.piDramAddress);
    pi.onWrite(0, (value) => { this.piDramAddress = value & 0xffffff; });
    pi.onRead(1, () => this.piCartAddress);
    pi.onWrite(1, (value) => { this.piCartAddress = value; });
    pi.onWrite(2, (value) => {
      const length = (value & 0xffffff) + 1;
      this.bus.piDmaToRdram(this.piDramAddress, this.piCartAddress, length);
      this.raiseMiInterrupt(MI_INTR_PI);
    });
    pi.onWrite(3, (value) => {
      const length = (value & 0xffffff) + 1;
      this.bus.piDmaToCart(this.piCartAddress, this.piDramAddress, length);
      this.raiseMiInterrupt(MI_INTR_PI);
    });
    pi.onRead(4, () => this.piStatus);
    pi.onWrite(4, (value) => {
      if (value & 2) {
        this.clearMiInterrupt(MI_INTR_PI);
      }
    });
    this.bus.mapMmio(PI_REGS_BASE, pi);
    this.piRegs = pi;
    const ri = new RegisterBlock("RI", 8);
    ri.onRead(7, () => this.bus.rdramSize);
    this.bus.mapMmio(RI_REGS_BASE, ri);
    this.riRegs = ri;
    const si = new RegisterBlock("SI", 4);
    si.onRead(0, () => this.siDramAddress);
    si.onWrite(0, (value) => { this.siDramAddress = value & 0xffffff; });
    si.onWrite(1, () => {
      this.bus.siDmaToPif(this.siDramAddress);
      this.processPifCommands();
      this.raiseMiInterrupt(MI_INTR_SI);
    });
    si.onWrite(2, () => {
      this.processPifCommands();
      this.bus.siDmaFromPif(this.siDramAddress);
      this.raiseMiInterrupt(MI_INTR_SI);
    });
    si.onRead(3, () => this.siStatus);
    si.onWrite(3, () => { this.clearMiInterrupt(MI_INTR_SI); });
    this.bus.mapMmio(SI_REGS_BASE, si);
    this.siRegs = si;
  }
  writeMiMask(value) {
    const pairs = [
      [MI_INTR_SP, 0], [MI_INTR_SI, 2], [MI_INTR_AI, 4],
      [MI_INTR_VI, 6], [MI_INTR_PI, 8], [MI_INTR_DP, 10],
    ];
    for (const [bit, shift] of pairs) {
      if (value & (1 << shift)) {
        this.miMask &= ~bit;
      }
      if (value & (1 << (shift + 1))) {
        this.miMask |= bit;
      }
    }
    this.updateCpuInterrupt();
  }
  raiseMiInterrupt(bit) {
    this.miIntr |= bit;
    this.updateCpuInterrupt();
  }
  clearMiInterrupt(bit) {
    this.miIntr &= ~bit;
    this.updateCpuInterrupt();
  }
  updateCpuInterrupt() {
    if (this.miIntr & this.miMask) {
      this.cpu.cop0.raiseInterrupt(2);
    } else {
      this.cpu.cop0.clearInterrupt(2);
    }
  }
  loadRom(bytes) {
    const header = this.bus.loadRom(bytes);
    return header;
  }
  bootFromRom() {
    if (!this.bus.header) {
      throw new Error("no cartridge loaded");
    }
    const bootCode = this.bus.rom.subarray(0x40, 0x1000);
    this.bus.writeBytes(0x04000040, bootCode.subarray(0, 0xfc0));
    const entry = this.bus.header.bootAddress;
    this.cpu.reset(entry);
    this.cpu.regs[20] = 1n;
    this.cpu.regs[22] = 0x3fn;
    this.cpu.regs[29] = 0xffffffffa4001ff0n;
    this.cpu.cop0.setStatus(0x34000000);
    return entry;
  }
  loadProgram(bytes, address = 0x80000400) {
    const physical = address & 0x1fffffff;
    this.bus.writeBytes(physical, bytes);
    this.cpu.reset(address);
    this.cpu.cop0.setStatus(0x34000001);
    return address;
  }
  processPifCommands() {
    const ram = this.bus.pifRam;
    let offset = 0;
    let channel = 0;
    while (offset < 63) {
      const txLen = ram[offset];
      if (txLen === 0xfe) {
        break;
      }
      if (txLen === 0xff) {
        offset += 1;
        continue;
      }
      if (txLen === 0x00) {
        channel += 1;
        offset += 1;
        continue;
      }
      const rxLen = ram[offset + 1] & 0x3f;
      const command = ram[offset + 2];
      const controller = this.controllers[channel & 3];
      const replyOffset = offset + 2 + txLen;
      if (!controller || !controller.connected) {
        ram[offset + 1] |= 0x80;
      } else if (command === 0x00 || command === 0xff) {
        const info = controller.infoBytes();
        for (let i = 0; i < Math.min(rxLen, info.length); i += 1) {
          ram[replyOffset + i] = info[i];
        }
      } else if (command === 0x01) {
        const poll = controller.pollBytes();
        for (let i = 0; i < Math.min(rxLen, poll.length); i += 1) {
          ram[replyOffset + i] = poll[i];
        }
      } else if (command === 0x02) {
        for (let i = 0; i < rxLen; i += 1) {
          ram[replyOffset + i] = 0;
        }
      } else if (command === 0x03) {
        controller.rumble = ram[offset + 3] !== 0;
      }
      offset += 2 + txLen + rxLen;
      channel += 1;
      if (channel > 5) {
        break;
      }
    }
    ram[63] = 0;
  }
  step() {
    const result = this.cpu.step();
    this.cycles += 1;
    if (!this.rsp.halted) {
      this.rsp.step();
    }
    this.vi.tick(1);
    this.ai.tick(1);
    return result;
  }
  runSteps(count) {
    let executed = 0;
    while (executed < count) {
      this.step();
      executed += 1;
    }
    return executed;
  }
  runFrame(maxSteps = 2000000) {
    const startFrame = this.vi.frameCount;
    let executed = 0;
    while (this.vi.frameCount === startFrame && executed < maxSteps) {
      this.step();
      executed += 1;
    }
    return executed;
  }
  presentFramebuffer() {
    if (this.vi.origin) {
      const width = this.vi.width || this.rdp.width;
      if (width !== this.rdp.width) {
        this.rdp.resize(width, this.rdp.height);
      }
      this.rdp.readFromRdram(this.bus, this.vi.origin);
    }
    return this.rdp.framebuffer;
  }
  saveState() {
    const state = {
      version: 1,
      cycles: this.cycles,
      cpu: this.cpu.snapshot(),
      rsp: this.rsp.snapshot(),
      rdp: this.rdp.snapshot(),
      vi: this.vi.snapshot(),
      ai: this.ai.snapshot(),
      controllers: this.controllers.map((c) => c.snapshot()),
      miIntr: this.miIntr,
      miMask: this.miMask,
      rdram: bytesToBase64(this.bus.rdram),
      dmem: bytesToBase64(this.bus.dmem),
      imem: bytesToBase64(this.bus.imem),
      sram: bytesToBase64(this.bus.sram),
      pifRam: bytesToBase64(this.bus.pifRam),
    };
    return JSON.stringify(state);
  }
  loadState(json) {
    const state = typeof json === "string" ? JSON.parse(json) : json;
    if (state.version !== 1) {
      throw new Error("unsupported savestate version: " + state.version);
    }
    this.cycles = state.cycles;
    this.cpu.restore(state.cpu);
    this.rsp.restore(state.rsp);
    this.rdp.restore(state.rdp);
    this.vi.restore(state.vi);
    this.ai.restore(state.ai);
    for (let i = 0; i < 4; i += 1) {
      this.controllers[i].restore(state.controllers[i]);
    }
    this.miIntr = state.miIntr;
    this.miMask = state.miMask;
    this.bus.rdram.set(base64ToBytes(state.rdram));
    this.bus.dmem.set(base64ToBytes(state.dmem));
    this.bus.imem.set(base64ToBytes(state.imem));
    this.bus.sram.set(base64ToBytes(state.sram));
    this.bus.pifRam.set(base64ToBytes(state.pifRam));
    this.updateCpuInterrupt();
  }
}
export class Debugger {
  constructor(system) {
    this.system = system;
    this.breakpoints = new Set();
    this.watchpoints = new Set();
    this.traceEnabled = false;
    this.trace = new RingBuffer(1024);
    this.lastStopReason = null;
  }
  addBreakpoint(address) {
    this.breakpoints.add(u32(address));
  }
  removeBreakpoint(address) {
    this.breakpoints.delete(u32(address));
  }
  clearBreakpoints() {
    this.breakpoints.clear();
  }
  hasBreakpoint(address) {
    return this.breakpoints.has(u32(address));
  }
  addWatchpoint(address, mode = "w") {
    this.watchpoints.add(u32(address));
    return this.system.bus.addWatchpoint(address & 0x1fffffff, mode);
  }
  step() {
    const pc = this.system.cpu.pc;
    const instruction = this.peekInstruction(pc);
    const result = this.system.step();
    if (this.traceEnabled) {
      this.trace.push({
        pc,
        instruction,
        text: disassemble(instruction, pc),
      });
    }
    return result;
  }
  peekInstruction(address) {
    try {
      return this.system.cpu.fetch32(address);
    } catch (err) {
      return 0;
    }
  }
  runUntilBreakpoint(maxSteps = 100000) {
    let executed = 0;
    while (executed < maxSteps) {
      if (executed > 0 && this.breakpoints.has(this.system.cpu.pc)) {
        this.lastStopReason = "breakpoint";
        return { executed, pc: this.system.cpu.pc, reason: "breakpoint" };
      }
      this.step();
      executed += 1;
    }
    this.lastStopReason = "maxSteps";
    return { executed, pc: this.system.cpu.pc, reason: "maxSteps" };
  }
  runUntilAddress(address, maxSteps = 100000) {
    const target = u32(address);
    let executed = 0;
    while (executed < maxSteps) {
      if (executed > 0 && this.system.cpu.pc === target) {
        this.lastStopReason = "address";
        return { executed, pc: target, reason: "address" };
      }
      this.step();
      executed += 1;
    }
    this.lastStopReason = "maxSteps";
    return { executed, pc: this.system.cpu.pc, reason: "maxSteps" };
  }
  disassembleAt(address, count = 8) {
    const lines = [];
    for (let i = 0; i < count; i += 1) {
      const addr = u32(address + i * 4);
      const instruction = this.peekInstruction(addr);
      lines.push({
        address: addr,
        instruction,
        text: disassemble(instruction, addr),
        breakpoint: this.breakpoints.has(addr),
      });
    }
    return lines;
  }
  registerDump() {
    const cpu = this.system.cpu;
    const names = [
      "zero", "at", "v0", "v1", "a0", "a1", "a2", "a3",
      "t0", "t1", "t2", "t3", "t4", "t5", "t6", "t7",
      "s0", "s1", "s2", "s3", "s4", "s5", "s6", "s7",
      "t8", "t9", "k0", "k1", "gp", "sp", "fp", "ra",
    ];
    const dump = {};
    for (let i = 0; i < 32; i += 1) {
      dump[names[i]] = cpu.getReg(i).toString();
    }
    dump.pc = cpu.pc;
    dump.hi = cpu.hi.toString();
    dump.lo = cpu.lo.toString();
    dump.cycles = cpu.cycles;
    return dump;
  }
  memoryDump(address, length = 64) {
    const physical = address & 0x1fffffff;
    return this.system.bus.readBytes(physical, length);
  }
}
export { CART_ROM_BASE, PIF_RAM_BASE, SP_STATUS_HALT };
