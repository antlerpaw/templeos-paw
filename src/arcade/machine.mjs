import { Cpu6502 } from "./cpu.mjs";
import { ArcadeVideo, buildFontTiles, makeTile } from "./video.mjs";
import { Psg } from "./psg.mjs";
import { InputSystem } from "./input.mjs";
import { Mapper, loadRom, buildINes } from "./rom.mjs";
import { assemble } from "./asm.mjs";
import {
  serializeState,
  deserializeState,
  jsonSection,
  parseJsonSection,
  SavestateSlots,
} from "./savestate.mjs";
import { Debugger } from "./debugger.mjs";
export const CPU_CLOCK_NTSC = 1789773;
export const FRAME_CYCLES = 29781;
export const SCANLINES_PER_FRAME = 262;
export const DOTS_PER_SCANLINE = 341;
export const WATCHDOG_LIMIT_FRAMES = 180;
export class ArcadeMachine {
  constructor(options = {}) {
    this.ram = new Uint8Array(2048);
    this.video = new ArcadeVideo(options.video ?? {});
    this.psg = new Psg(options.psg ?? {});
    this.input = new InputSystem();
    this.mapper = null;
    this.rom = null;
    this.title = "";
    this.frameCount = 0;
    this.totalCycles = 0;
    this.watchdogFrames = 0;
    this.watchdogEnabled = options.watchdog ?? true;
    this.dmaStallCycles = 0;
    this.slots = new SavestateSlots(10);
    this.cpu = new Cpu6502({
      read: (address) => this.readMemory(address),
      write: (address, value) => this.writeMemory(address, value),
    });
    this.debugger = new Debugger(this);
    this.audioBuffer = [];
    this.lastFrameCycles = 0;
  }
  loadRomBytes(bytes, options = {}) {
    const rom = loadRom(bytes, options);
    this.loadRomObject(rom);
    return rom;
  }
  loadRomObject(rom) {
    this.rom = rom;
    this.title = rom.title ?? "";
    this.mapper = new Mapper(rom);
    this.video.mirroring = rom.mirroring ?? "horizontal";
    this.video.loadChr(this.mapper.chr);
    this.reset();
  }
  reset() {
    this.ram.fill(0);
    this.video.reset();
    if (this.mapper) this.video.loadChr(this.mapper.chr);
    this.psg.reset();
    this.frameCount = 0;
    this.totalCycles = 0;
    this.watchdogFrames = 0;
    this.dmaStallCycles = 0;
    this.audioBuffer = [];
    this.cpu.reset();
    return this.cpu.pc;
  }
  powerOn() {
    this.input.coin.reset();
    return this.reset();
  }
  readMemory(address) {
    const addr = address & 0xffff;
    if (addr < 0x2000) return this.ram[addr & 0x07ff];
    if (addr < 0x4000) return this.video.readRegister(addr & 7);
    if (addr === 0x4016) return this.input.readController(0);
    if (addr === 0x4017) return this.input.readController(1);
    if (addr === 0x4018) return this.input.readCoinPort();
    if (addr === 0x4019) return this.input.readDipPort(0);
    if (addr === 0x401a) return this.input.readDipPort(1);
    if (addr === 0x401b) return this.input.coin.credits & 0xff;
    if (addr >= 0x4000 && addr < 0x4010) return this.psg.readRegister(addr & 0x0f);
    if (this.mapper) return this.mapper.cpuRead(addr);
    return 0;
  }
  writeMemory(address, value) {
    const addr = address & 0xffff;
    const v = value & 0xff;
    if (addr < 0x2000) {
      this.ram[addr & 0x07ff] = v;
      return;
    }
    if (addr < 0x4000) {
      this.video.writeRegister(addr & 7, v);
      return;
    }
    if (addr === 0x4014) {
      this.performOamDma(v);
      return;
    }
    if (addr === 0x4016) {
      this.input.writeControllerPort(v);
      return;
    }
    if (addr === 0x4018) {
      this.watchdogFrames = 0;
      return;
    }
    if (addr === 0x4019) {
      this.psg.selectRegister(v);
      return;
    }
    if (addr === 0x401a) {
      this.psg.writeSelected(v);
      return;
    }
    if (addr >= 0x4000 && addr < 0x4010) {
      this.psg.writeRegister(addr & 0x0f, v);
      return;
    }
    if (this.mapper) {
      const beforeMirroring = this.mapper.mirroring;
      this.mapper.cpuWrite(addr, v);
      if (this.mapper.mirroring !== beforeMirroring) {
        this.video.mirroring = this.mapper.mirroring;
      }
      this.syncChrFromMapper();
    }
  }
  syncChrFromMapper() {
    if (!this.mapper) return;
    for (let i = 0; i < 0x2000; i += 1) {
      this.video.chr[i] = this.mapper.ppuRead(i);
    }
  }
  performOamDma(page) {
    const base = (page & 0xff) << 8;
    const bytes = new Uint8Array(256);
    for (let i = 0; i < 256; i += 1) bytes[i] = this.readMemory(base + i);
    this.video.dmaOam(bytes);
    this.dmaStallCycles += this.cpu.cycles % 2 === 0 ? 513 : 514;
  }
  stepCpu() {
    if (this.dmaStallCycles > 0) {
      const stall = this.dmaStallCycles;
      this.dmaStallCycles = 0;
      this.cpu.cycles += stall;
      this.totalCycles += stall;
      this.advanceDevices(stall);
      return stall;
    }
    const cycles = this.cpu.step();
    this.totalCycles += cycles;
    this.advanceDevices(cycles);
    return cycles;
  }
  advanceDevices(cpuCycles) {
    const dots = cpuCycles * 3;
    this.video.tickDots(dots);
    if (this.video.consumeNmi()) this.cpu.triggerNmi();
    this.psg.tick(cpuCycles);
  }
  runFrame() {
    const startCycles = this.totalCycles;
    let spent = 0;
    while (spent < FRAME_CYCLES) {
      spent += this.stepCpu();
    }
    this.lastFrameCycles = this.totalCycles - startCycles;
    this.frameCount += 1;
    this.input.endFrame();
    const audio = this.psg.render(Math.floor(this.psg.sampleRate / 60));
    this.audioBuffer.push(audio);
    if (this.audioBuffer.length > 10) this.audioBuffer.shift();
    if (this.watchdogEnabled) {
      this.watchdogFrames += 1;
      if (this.watchdogFrames > WATCHDOG_LIMIT_FRAMES) {
        this.watchdogFrames = 0;
        this.reset();
        return { frame: this.frameCount, watchdogReset: true, cycles: this.lastFrameCycles };
      }
    }
    return { frame: this.frameCount, watchdogReset: false, cycles: this.lastFrameCycles };
  }
  runFrames(count) {
    const results = [];
    for (let i = 0; i < count; i += 1) results.push(this.runFrame());
    return results;
  }
  runSeconds(seconds) {
    return this.runFrames(Math.round(seconds * 60));
  }
  insertCoin(slot = 0) {
    return this.input.insertCoin(slot);
  }
  pressStart(player = 0) {
    const players = player === 1 ? 2 : 1;
    if (!this.input.coin.consumeCredits(players)) return false;
    this.input.pressStart(player);
    return true;
  }
  kickWatchdog() {
    this.watchdogFrames = 0;
  }
  saveState() {
    const sections = new Map();
    sections.set("cpu", jsonSection(this.cpu.snapshot()));
    sections.set("ram", Uint8Array.from(this.ram));
    const video = this.video.snapshot();
    sections.set("video-meta", jsonSection({
      ctrl: video.ctrl,
      mask: video.mask,
      status: video.status,
      oamAddr: video.oamAddr,
      scrollX: video.scrollX,
      scrollY: video.scrollY,
      vramAddr: video.vramAddr,
      writeLatch: video.writeLatch,
      readBuffer: video.readBuffer,
      scanline: video.scanline,
      dot: video.dot,
      frame: video.frame,
      mirroring: video.mirroring,
    }));
    sections.set("chr", video.chr);
    sections.set("nametable", video.nametable);
    sections.set("palette", video.paletteRam);
    sections.set("oam", video.oam);
    sections.set("psg", jsonSection(this.psg.snapshot()));
    sections.set("input", jsonSection(this.input.snapshot()));
    if (this.mapper) {
      const mapper = this.mapper.snapshot();
      sections.set("mapper-meta", jsonSection({
        prgBank16k: mapper.prgBank16k,
        chrBank8k: mapper.chrBank8k,
        mirroring: mapper.mirroring,
        shiftRegister: mapper.shiftRegister,
        control: mapper.control,
        chrBank0: mapper.chrBank0,
        chrBank1: mapper.chrBank1,
        prgBankReg: mapper.prgBankReg,
        axromBank: mapper.axromBank,
      }));
      sections.set("sram", mapper.sram);
      sections.set("mapper-chr", mapper.chr);
    }
    sections.set("machine", jsonSection({
      frameCount: this.frameCount,
      totalCycles: this.totalCycles,
      watchdogFrames: this.watchdogFrames,
      title: this.title,
    }));
    return serializeState(sections, { frame: this.frameCount, title: this.title });
  }
  loadState(bytes) {
    const { sections, metadata } = deserializeState(bytes);
    const required = ["cpu", "ram", "video-meta", "chr", "nametable", "palette", "oam", "psg", "input", "machine"];
    for (const name of required) {
      if (!sections.has(name)) throw new Error(`savestate missing section: ${name}`);
    }
    this.cpu.restore(parseJsonSection(sections.get("cpu")));
    this.ram.set(sections.get("ram"));
    const videoMeta = parseJsonSection(sections.get("video-meta"));
    this.video.restore({
      ...videoMeta,
      chr: sections.get("chr"),
      nametable: sections.get("nametable"),
      paletteRam: sections.get("palette"),
      oam: sections.get("oam"),
    });
    const psgState = parseJsonSection(sections.get("psg"));
    psgState.registers = Uint8Array.from(psgState.registers);
    this.psg.restore(psgState);
    this.input.restore(parseJsonSection(sections.get("input")));
    if (this.mapper && sections.has("mapper-meta")) {
      const mapperMeta = parseJsonSection(sections.get("mapper-meta"));
      this.mapper.restore({
        ...mapperMeta,
        sram: sections.get("sram"),
        chr: sections.get("mapper-chr"),
      });
    }
    const machine = parseJsonSection(sections.get("machine"));
    this.frameCount = machine.frameCount | 0;
    this.totalCycles = machine.totalCycles | 0;
    this.watchdogFrames = machine.watchdogFrames | 0;
    return metadata;
  }
  saveToSlot(slot) {
    return this.slots.save(slot, this.saveState(), { frame: this.frameCount, title: this.title });
  }
  loadFromSlot(slot) {
    return this.loadState(this.slots.load(slot));
  }
  frameBuffer() {
    return this.video.renderFrame();
  }
  statusReport() {
    const lines = [];
    lines.push(`title: ${this.title || "(none)"}`);
    lines.push(`frame: ${this.frameCount} cycles: ${this.totalCycles}`);
    lines.push(`cpu: ${this.cpu.registersToString()}`);
    lines.push(`credits: ${this.input.coin.credits} coins: ${this.input.coin.coinsInserted}`);
    lines.push(`dip: ${this.input.dipBank.describe().map((d) => `${d.name}=${d.label}`).join(", ")}`);
    lines.push(`video: scanline=${this.video.scanline} frame=${this.video.frame} mirroring=${this.video.mirroring}`);
    lines.push(`watchdog: ${this.watchdogFrames}/${WATCHDOG_LIMIT_FRAMES}`);
    return lines.join("\n");
  }
}
export const DEMO_SOURCE = `
        .org $8000
reset:
        sei
        cld
        ldx #$ff
        txs
        lda #$00
        sta $2000
        sta $2001
        ldx #$00
clear_ram:
        sta $0000,x
        sta $0200,x
        inx
        bne clear_ram
        lda #$3f
        sta $2006
        lda #$00
        sta $2006
        ldx #$00
palette_loop:
        lda palette,x
        sta $2007
        inx
        cpx #$20
        bne palette_loop
        lda #$20
        sta $2006
        lda #$a0
        sta $2006
        ldx #$00
title_loop:
        lda title,x
        beq title_done
        sta $2007
        inx
        jmp title_loop
title_done:
        lda #$22
        sta $2006
        lda #$60
        sta $2006
        ldx #$00
prompt_loop:
        lda prompt,x
        beq prompt_done
        sta $2007
        inx
        jmp prompt_loop
prompt_done:
        lda #$00
        sta $2005
        sta $2005
        lda #$90
        sta $2000
        lda #$1e
        sta $2001
        lda #$00
        sta $10
        sta $11
        sta $12
main_loop:
        lda $4018
        sta $4018
        lda $401b
        sta $13
        cmp #$00
        beq no_credit
        lda #$01
        sta $12
no_credit:
        lda $10
        clc
        adc #$01
        sta $10
        bne main_loop
        inc $11
        lda $11
        and #$07
        sta $11
        tax
        lda notes_lo,x
        sta $4000
        lda notes_hi,x
        sta $4001
        lda #$0c
        sta $4008
        lda #$fe
        sta $4007
        jmp main_loop
nmi:
        pha
        lda $10
        sta $2005
        lda #$00
        sta $2005
        lda $12
        beq nmi_done
        lda #$40
        sta $0200
        lda #$41
        sta $0201
        lda #$00
        sta $0202
        lda $10
        sta $0203
        lda #$02
        sta $4014
nmi_done:
        pla
        rti
irq:
        rti
palette:
        .byte $0f,$00,$10,$20, $0f,$06,$16,$26
        .byte $0f,$09,$19,$29, $0f,$0c,$1c,$2c
        .byte $0f,$00,$10,$20, $0f,$06,$16,$26
        .byte $0f,$09,$19,$29, $0f,$0c,$1c,$2c
title:
        .asciiz "PAW ARCADE"
prompt:
        .asciiz "INSERT COIN"
notes_lo:
        .byte $f8,$c8,$a8,$8e,$7c,$6a,$5e,$54
notes_hi:
        .byte $01,$01,$01,$01,$01,$01,$01,$01
        .org $fffa
        .word nmi
        .word reset
        .word irq
`;
export function buildDemoRom() {
  const assembled = assemble(DEMO_SOURCE, { origin: 0x8000 });
  const prg = new Uint8Array(32768);
  prg.set(assembled.bytes.subarray(0, Math.min(assembled.bytes.length, 0x8000)), 0);
  const vectorOffset = assembled.symbols.get("nmi");
  if (vectorOffset !== undefined) {
    const nmiAddress = vectorOffset;
    const resetAddress = assembled.symbols.get("reset");
    const irqAddress = assembled.symbols.get("irq");
    prg[0x7ffa] = nmiAddress & 0xff;
    prg[0x7ffb] = (nmiAddress >> 8) & 0xff;
    prg[0x7ffc] = resetAddress & 0xff;
    prg[0x7ffd] = (resetAddress >> 8) & 0xff;
    prg[0x7ffe] = irqAddress & 0xff;
    prg[0x7fff] = (irqAddress >> 8) & 0xff;
  }
  const chr = new Uint8Array(8192);
  chr.set(buildFontTiles(), 0);
  const heart = makeTile([
    ".##..##.",
    "########",
    "########",
    "########",
    ".######.",
    "..####..",
    "...##...",
    "........",
  ]);
  chr.set(heart, 0x41 * 16);
  const star = makeTile([
    "...##...",
    "...##...",
    ".######.",
    "..####..",
    ".##..##.",
    "##....##",
    "........",
    "........",
  ]);
  chr.set(star, 0x42 * 16);
  return buildINes({ prg, chr, mapper: 0, mirroring: "horizontal" });
}
export function createDemoMachine(options = {}) {
  const machine = new ArcadeMachine(options);
  machine.loadRomBytes(buildDemoRom());
  machine.title = "PAW ARCADE DEMO";
  return machine;
}
