import { Bios } from "./bios.mjs";
import { Memory } from "./core.mjs";
import { Cpu } from "./cpu.mjs";
import { DiskImage, Keyboard, PortBus, TextScreen, Timer } from "./devices.mjs";

export class Machine {
  constructor(options = {}) {
    this.memory = options.memory ?? new Memory();
    this.screen = options.screen ?? new TextScreen();
    this.keyboard = options.keyboard ?? new Keyboard();
    this.timer = options.timer ?? new Timer();
    this.ports = options.ports ?? new PortBus();
    this.disk = options.disk ?? null;
    this.bios = new Bios(this);
    this.instructionsPerTick = options.instructionsPerTick ?? 1024;
    this.cpu = new Cpu(this.memory, {
      onInterrupt: (number, cpu) => this.bios.handleInterrupt(number, cpu),
      onPortIn: (port, size) => this.ports.read(port, size),
      onPortOut: (port, size, value) => this.ports.write(port, size, value),
      onInstruction: () => {
        if (this.cpu.instructionsExecuted % this.instructionsPerTick === 0) {
          this.timer.advance(1);
        }
      },
    });
    this.installDefaultPorts();
  }
  installDefaultPorts() {
    this.ports.onRead(0x60, () => {
      const key = this.keyboard.peek();
      return key ? key.ascii : 0;
    });
    this.ports.onRead(0x64, () => (this.keyboard.hasKey() ? 0x01 : 0x00));
    this.ports.onRead(0x40, () => this.timer.ticks & 0xff);
    this.ports.onRead(0x41, () => (this.timer.ticks >> 8) & 0xff);
    this.ports.onWrite(0x20, () => {});
    this.ports.onWrite(0x21, () => {});
    this.ports.onWrite(0xa0, () => {});
    this.ports.onWrite(0xa1, () => {});
  }
  reset() {
    this.memory.clear();
    this.cpu.reset();
    this.screen.clear();
    this.keyboard.clear();
    this.timer.setTicks(0);
    this.cpu.regs.flags.if = true;
  }
  loadProgram(bytes, segment = 0, offset = 0x7c00) {
    this.memory.load(segment, offset, bytes);
    this.cpu.regs.cs = segment;
    this.cpu.regs.ip = offset;
    this.cpu.regs.ds = segment;
    this.cpu.regs.es = segment;
    this.cpu.regs.ss = segment;
    this.cpu.regs.sp = offset === 0 ? 0xfffe : offset;
    this.cpu.halted = false;
  }
  attachDisk(disk) {
    this.disk = disk;
    return disk;
  }
  createDisk(image, geometry) {
    return this.attachDisk(new DiskImage(image, geometry));
  }
  step() {
    return this.cpu.step();
  }
  run(maxInstructions = 100000) {
    return this.cpu.run(maxInstructions);
  }
  runUntilHalt(maxInstructions = 1000000) {
    return this.cpu.run(maxInstructions);
  }
  pressKey(ascii, scanCode) {
    this.keyboard.pushKey(ascii, scanCode);
    if (this.cpu.waitingForKey) {
      this.cpu.waitingForKey = false;
      this.cpu.halted = false;
    }
  }
  typeText(text) {
    this.keyboard.pushString(text);
    if (this.cpu.waitingForKey && this.keyboard.hasKey()) {
      this.cpu.waitingForKey = false;
      this.cpu.halted = false;
    }
  }
  screenText() {
    return this.screen.text();
  }
  snapshot() {
    return {
      registers: this.cpu.regs.snapshot(),
      halted: this.cpu.halted,
      instructionsExecuted: this.cpu.instructionsExecuted,
      screen: this.screen.snapshot(),
      timerTicks: this.timer.ticks,
      keyboardQueued: this.keyboard.length,
    };
  }
}
export function createMachine(options = {}) {
  return new Machine(options);
}
