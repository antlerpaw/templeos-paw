import { CPU68000 } from "./cpu68k.mjs";
import { Z80 } from "./z80.mjs";
import { VDP } from "./vdp.mjs";
import { GenesisAudio } from "./audio.mjs";
import { Cartridge, buildRom, loadCartridge } from "./cartridge.mjs";
import { ControllerPorts } from "./controller.mjs";
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
export function bytesToBase64(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = bytes[i + 1] ?? 0;
    const c = bytes[i + 2] ?? 0;
    out += B64[a >> 2];
    out += B64[((a & 3) << 4) | (b >> 4)];
    out += i + 1 < bytes.length ? B64[((b & 15) << 2) | (c >> 6)] : "=";
    out += i + 2 < bytes.length ? B64[c & 63] : "=";
  }
  return out;
}
export function base64ToBytes(text) {
  const clean = text.replace(/=+$/, "");
  const out = [];
  let buffer = 0;
  let bits = 0;
  for (const ch of clean) {
    const value = B64.indexOf(ch);
    if (value < 0) throw new Error("invalid base64 in savestate");
    buffer = (buffer << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((buffer >> bits) & 0xff);
    }
  }
  return Uint8Array.from(out);
}
export class GenesisBus {
  constructor(system) {
    this.system = system;
  }
  read8(address) {
    const a = address & 0xffffff;
    const sys = this.system;
    if (a < 0x400000) return sys.cartridge ? sys.cartridge.read8(a) : 0xff;
    if (a >= 0xa00000 && a < 0xa10000) return sys.z80Ram[a & 0x1fff];
    if (a >= 0xa10000 && a < 0xa10020) return sys.controllers.read(a);
    if (a === 0xa11100) return sys.z80BusRequested ? 0x00 : 0x01;
    if (a === 0xa11200) return sys.z80Reset ? 0x00 : 0x01;
    if (a >= 0xc00000 && a < 0xc00010) {
      const word = this.read16(a & ~1);
      return (a & 1) ? word & 0xff : word >> 8;
    }
    if (a >= 0xff0000) return sys.ram[a & 0xffff];
    return 0xff;
  }
  write8(address, value) {
    const a = address & 0xffffff;
    const sys = this.system;
    value &= 0xff;
    if (a < 0x400000) {
      if (sys.cartridge) sys.cartridge.write8(a, value);
      return;
    }
    if (a >= 0xa00000 && a < 0xa10000) {
      sys.z80Ram[a & 0x1fff] = value;
      return;
    }
    if (a >= 0xa10000 && a < 0xa10020) {
      sys.controllers.write(a, value);
      return;
    }
    if (a === 0xa11100) {
      sys.z80BusRequested = (value & 1) !== 0;
      return;
    }
    if (a === 0xa11200) {
      sys.z80Reset = (value & 1) === 0;
      if (!sys.z80Reset) sys.z80.reset();
      return;
    }
    if (a === 0xa130f1 && sys.cartridge) {
      sys.cartridge.setSramEnabled((value & 1) !== 0);
      return;
    }
    if (a >= 0xc00000 && a < 0xc00010) {
      this.write16(a & ~1, (value << 8) | value);
      return;
    }
    if (a >= 0xff0000) sys.ram[a & 0xffff] = value;
  }
  read16(address) {
    const a = address & 0xffffff;
    const sys = this.system;
    if (a >= 0xc00000 && a < 0xc00010) {
      const offset = a & 0x0c;
      if (offset === 0x00) return sys.vdp.readDataWord();
      if (offset === 0x04) return sys.vdp.readStatus();
      if (offset === 0x08) return sys.vdp.readHV();
      return 0xffff;
    }
    return (this.read8(a) << 8) | this.read8(a + 1);
  }
  write16(address, value) {
    const a = address & 0xffffff;
    const sys = this.system;
    value &= 0xffff;
    if (a >= 0xc00000 && a < 0xc00010) {
      const offset = a & 0x0c;
      if (offset === 0x00) sys.vdp.writeDataPort(value);
      else if (offset === 0x04) sys.vdp.writeControlWord(value);
      return;
    }
    this.write8(a, value >> 8);
    this.write8(a + 1, value);
  }
  read32(address) {
    return ((this.read16(address) << 16) | this.read16(address + 2)) >>> 0;
  }
  write32(address, value) {
    this.write16(address, value >>> 16);
    this.write16(address + 2, value);
  }
}
export class Genesis {
  constructor(options = {}) {
    this.region = options.region ?? "NTSC";
    this.pal = this.region === "PAL";
    this.ram = new Uint8Array(0x10000);
    this.z80Ram = new Uint8Array(0x2000);
    this.controllers = new ControllerPorts({ pal: this.pal });
    this.audio = new GenesisAudio({ sampleRate: options.sampleRate ?? 44100 });
    this.vdp = new VDP({ dmaRead: (address) => this.bus.read16(address) });
    this.cartridge = null;
    this.z80BusRequested = false;
    this.z80Reset = true;
    this.z80Bank = 0;
    this.bus = new GenesisBus(this);
    this.cpu = new CPU68000(this.bus);
    this.z80 = new Z80({
      read8: (address) => this.readZ80(address),
      write8: (address, value) => this.writeZ80(address, value),
      ioRead: () => 0xff,
      ioWrite: () => {},
    });
    this.frameCount = 0;
    this.totalCycles = 0;
    if (options.rom) this.loadRom(options.rom);
  }
  loadRom(bytes) {
    this.cartridge = bytes instanceof Cartridge ? bytes : loadCartridge(bytes);
    this.reset();
    return this.cartridge.header;
  }
  reset() {
    this.ram.fill(0);
    this.z80Ram.fill(0);
    this.vdp.reset();
    this.audio.reset();
    this.controllers.reset();
    this.z80.reset();
    this.z80BusRequested = false;
    this.z80Reset = true;
    this.frameCount = 0;
    this.totalCycles = 0;
    if (this.cartridge) this.cpu.reset();
    else {
      this.cpu.pc = 0x200;
      this.cpu.a[7] = 0xff0000;
      this.cpu.sr = 0x2700;
    }
  }
  readZ80(address) {
    const a = address & 0xffff;
    if (a < 0x2000) return this.z80Ram[a];
    if (a >= 0x4000 && a < 0x4004) return this.audio.ym2612.readStatus();
    if (a >= 0x6000 && a < 0x6100) return 0xff;
    if (a >= 0x7f00 && a < 0x8000) return 0xff;
    if (a >= 0x8000) {
      const romAddress = ((this.z80Bank << 15) | (a & 0x7fff)) & 0xffffff;
      return this.bus.read8(romAddress);
    }
    return 0xff;
  }
  writeZ80(address, value) {
    const a = address & 0xffff;
    value &= 0xff;
    if (a < 0x2000) {
      this.z80Ram[a] = value;
      return;
    }
    if (a >= 0x4000 && a < 0x4004) {
      this.audio.ym2612.writePort(a & 3, value);
      return;
    }
    if (a === 0x6000) {
      this.z80Bank = ((this.z80Bank << 1) | (value & 1)) & 0x1ff;
      return;
    }
    if (a >= 0x7f00 && a < 0x8000) {
      this.audio.psg.write(value);
      return;
    }
    if (a >= 0x8000) {
      const target = ((this.z80Bank << 15) | (a & 0x7fff)) & 0xffffff;
      this.bus.write8(target, value);
    }
  }
  get cyclesPerFrame() { return this.pal ? 151000 : 127856; }
  get framesPerSecond() { return this.pal ? 50 : 60; }
  stepFrame() {
    const targetCycles = this.cyclesPerFrame;
    let used = 0;
    const lines = this.pal ? 313 : 262;
    const cyclesPerLine = Math.floor(targetCycles / lines);
    for (let line = 0; line < lines; line++) {
      let lineUsed = 0;
      while (lineUsed < cyclesPerLine) {
        const cycles = this.cpu.step();
        lineUsed += cycles;
        used += cycles;
        this.controllers.advanceCycles(cycles);
        if (!this.z80BusRequested && !this.z80Reset) {
          this.z80.run(Math.max(1, Math.round(cycles * 3579545 / 7670454)));
        }
        if (this.cpu.stopped) break;
      }
      this.vdp.scanline = line;
      if (line < this.vdp.height) this.vdp.renderScanline(line);
      if (line === this.vdp.height) {
        this.vdp.vblank = true;
        if (this.vdp.vIntEnabled) this.cpu.raiseInterrupt(6);
      }
      if (line < this.vdp.height && this.vdp.hIntEnabled && this.vdp.regs[10] > 0 &&
          line > 0 && line % (this.vdp.regs[10] + 1) === 0) {
        this.cpu.raiseInterrupt(4);
      }
      if (this.cpu.stopped && line > this.vdp.height) break;
    }
    this.vdp.vblank = false;
    this.vdp.frameCount++;
    this.frameCount++;
    this.totalCycles += used;
    if (!this.z80BusRequested && !this.z80Reset) this.z80.requestInterrupt();
    const audioSamples = Math.floor(this.audio.sampleRate / this.framesPerSecond);
    const audio = this.audio.render(audioSamples);
    return {
      frame: this.frameCount,
      cycles: used,
      width: this.vdp.width,
      height: this.vdp.height,
      framebuffer: this.vdp.framebuffer.slice(0, 320 * this.vdp.height * 4),
      audio,
      audioSamples,
    };
  }
  runFrames(count) {
    let result = null;
    for (let i = 0; i < count; i++) result = this.stepFrame();
    return result;
  }
  setButtons(port, state) {
    this.controllers.port(port).setButtons(state);
  }
  serialize() {
    return {
      format: "templeos-paw-genesis-savestate",
      version: 1,
      region: this.region,
      frameCount: this.frameCount,
      totalCycles: this.totalCycles,
      cpu: this.cpu.serialize(),
      z80: this.z80.serialize(),
      z80BusRequested: this.z80BusRequested,
      z80Reset: this.z80Reset,
      z80Bank: this.z80Bank,
      ram: bytesToBase64(this.ram),
      z80Ram: bytesToBase64(this.z80Ram),
      vdp: {
        ...this.vdp.serialize(),
        vram: bytesToBase64(this.vdp.vram),
      },
      audio: this.audio.serialize(),
      controllers: this.controllers.serialize(),
      sram: this.cartridge ? bytesToBase64(this.cartridge.sram) : "",
      sramEnabled: this.cartridge ? this.cartridge.sramEnabled : false,
    };
  }
  deserialize(state) {
    if (state.format !== "templeos-paw-genesis-savestate") {
      throw new Error("not a TempleOS-paw Genesis savestate");
    }
    if (state.version !== 1) throw new Error(`unsupported savestate version ${state.version}`);
    this.region = state.region;
    this.pal = this.region === "PAL";
    this.frameCount = state.frameCount;
    this.totalCycles = state.totalCycles;
    this.cpu.deserialize(state.cpu);
    this.z80.deserialize(state.z80);
    this.z80BusRequested = Boolean(state.z80BusRequested);
    this.z80Reset = Boolean(state.z80Reset);
    this.z80Bank = state.z80Bank;
    this.ram.set(base64ToBytes(state.ram));
    this.z80Ram.set(base64ToBytes(state.z80Ram));
    const vdpState = { ...state.vdp, vram: Array.from(base64ToBytes(state.vdp.vram)) };
    this.vdp.deserialize(vdpState);
    this.audio.deserialize(state.audio);
    this.controllers.deserialize(state.controllers);
    if (this.cartridge && state.sram) {
      this.cartridge.loadSram(base64ToBytes(state.sram));
      this.cartridge.sramEnabled = Boolean(state.sramEnabled);
    }
  }
  saveState() { return JSON.stringify(this.serialize()); }
  loadState(json) { this.deserialize(JSON.parse(json)); }
}
export function createGenesisWithProgram(program, options = {}) {
  const rom = buildRom({ program, ...options });
  const system = new Genesis({ region: options.region });
  system.loadRom(rom);
  return system;
}
