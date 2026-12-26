import test from "node:test";
import assert from "node:assert/strict";
import { NES } from "../src/nes/nes.mjs";
import { buildINES, parseINES, MIRRORING } from "../src/nes/ines.mjs";
import { assemble } from "../src/nes/assembler.mjs";
import { disassembleBytes, disassembleToText } from "../src/nes/disasm.mjs";
import { OFFICIAL_OPCODE_COUNT } from "../src/nes/opcodes.mjs";
import { BUTTON } from "../src/nes/controller.mjs";

function runProgram(source, options = {}) {
  const nes = new NES();
  const { labels } = nes.loadProgram(source, options);
  if (labels.has("done")) {
    nes.runUntilPc(labels.get("done"), 200000);
  }
  return { nes, labels };
}

function chrWithTile1() {
  const chr = new Uint8Array(0x2000);
  for (let i = 0; i < 8; i += 1) {
    chr[16 + i] = 0xff;
    chr[16 + 8 + i] = 0x00;
  }
  for (let i = 0; i < 8; i += 1) {
    chr[32 + i] = 0x00;
    chr[32 + 8 + i] = 0xff;
  }
  return chr;
}

test("official opcode table has 151 entries", () => {
  assert.equal(OFFICIAL_OPCODE_COUNT, 151);
});

test("iNES build/parse roundtrip", () => {
  const prg = new Uint8Array(0x8000).fill(0xea);
  const chr = new Uint8Array(0x2000).fill(0x42);
  const bytes = buildINES({ prgRom: prg, chrRom: chr, mapper: 1, mirroring: MIRRORING.VERTICAL, battery: true });
  const rom = parseINES(bytes);
  assert.equal(rom.mapper, 1);
  assert.equal(rom.mirroring, "vertical");
  assert.equal(rom.battery, true);
  assert.equal(rom.prgSize, 0x8000);
  assert.equal(rom.chrRom[0], 0x42);
  assert.throws(() => parseINES(new Uint8Array([1, 2, 3])), /truncated/);
  assert.throws(() => parseINES(new Uint8Array(16)), /magic/);
});

test("assembler labels, directives and disassembler agree", () => {
  const { bytes, labels } = assemble(`
    .org $8000
  start:
    LDA #$2a
    STA $10
    JMP start
    .byte $01, "AB"
    .word start
  `);
  assert.equal(labels.get("start"), 0x8000);
  assert.deepEqual([...bytes.slice(0, 7)], [0xa9, 0x2a, 0x85, 0x10, 0x4c, 0x00, 0x80]);
  const text = disassembleToText(bytes.slice(0, 7), 0x8000);
  assert.match(text, /LDA #\$2A/);
  assert.match(text, /JMP \$8000/);
  const decoded = disassembleBytes(Uint8Array.from([0xb1, 0x10, 0x6c, 0xff, 0x02]), 0x8000);
  assert.equal(decoded[0].text, "LDA ($10),Y");
  assert.equal(decoded[1].text, "JMP ($02FF)");
});

test("6502 fibonacci program", () => {
  const { nes } = runProgram(`
    LDA #0
    STA $10
    LDA #1
    STA $11
    LDX #8
  loop:
    LDA $10
    CLC
    ADC $11
    STA $12
    LDA $11
    STA $10
    LDA $12
    STA $11
    DEX
    BNE loop
  done:
    JMP done
  `);
  assert.equal(nes.peekMemory(0x11), 34);
  assert.equal(nes.peekMemory(0x10), 21);
});

test("6502 loop, indexed addressing and memory sum", () => {
  const { nes } = runProgram(`
    LDX #0
    LDA #0
    STA $20
  fill:
    TXA
    STA $0300,X
    INX
    CPX #16
    BNE fill
    LDX #0
  sum:
    LDA $20
    CLC
    ADC $0300,X
    STA $20
    INX
    CPX #16
    BNE sum
  done:
    JMP done
  `);
  assert.equal(nes.peekMemory(0x20), 120);
  assert.equal(nes.peekMemory(0x030f), 15);
});

test("6502 stack, JSR/RTS, PHA/PLA", () => {
  const { nes } = runProgram(`
    LDA #$77
    PHA
    LDA #0
    PLA
    STA $10
    JSR double
    STA $11
  done:
    JMP done
  double:
    ASL A
    RTS
  `);
  assert.equal(nes.peekMemory(0x10), 0x77);
  assert.equal(nes.peekMemory(0x11), 0xee);
});

test("6502 branches, compare and signed overflow", () => {
  const { nes } = runProgram(`
    LDA #$50
    CLC
    ADC #$50
    BVS overflow
    LDA #$ff
    STA $10
  overflow:
    STA $10
    LDA #$10
    CMP #$20
    BCC carryClear
    LDA #$ee
    STA $11
  carryClear:
    LDA #$42
    STA $11
  done:
    JMP done
  `);
  assert.equal(nes.peekMemory(0x10), 0xa0);
  assert.equal(nes.peekMemory(0x11), 0x42);
});

test("6502 SBC, BIT, shifts and rotates", () => {
  const { nes } = runProgram(`
    SEC
    LDA #$30
    SBC #$10
    STA $10
    LDA #$c0
    STA $11
    BIT $11
    LDA #$81
    ASL A
    ROL A
    STA $12
    LSR A
    STA $13
  done:
    JMP done
  `);
  assert.equal(nes.peekMemory(0x10), 0x20);
  assert.equal(nes.peekMemory(0x12), 0x05);
  assert.equal(nes.peekMemory(0x13), 0x02);
});

test("6502 decimal mode is disabled like NES", () => {
  const { nes } = runProgram(`
    SED
    LDA #$09
    CLC
    ADC #$01
    STA $10
    CLD
  done:
    JMP done
  `);
  assert.equal(nes.peekMemory(0x10), 0x0a);
});

test("6502 indirect JMP page-boundary bug", () => {
  const { nes } = runProgram(`
    LDA #$34
    STA $02ff
    LDA #$12
    STA $0200
    LDA #$99
    STA $0300
    JMP ($02ff)
  done:
    JMP done
  `);
  nes.runUntilPc(0x1234, 1000);
  assert.equal(nes.cpu.pc, 0x1234);
});

test("6502 page-cross adds a cycle, stores do not", () => {
  const nes = new NES();
  const { labels } = nes.loadProgram(`
    LDX #1
  crossed:
    LDA $80ff,X
    LDA $8100,X
    STA $80ff,X
  done:
    JMP done
  `);
  nes.runUntilPc(labels.get("crossed"));
  assert.equal(nes.stepInstruction(), 5);
  assert.equal(nes.stepInstruction(), 4);
  assert.equal(nes.stepInstruction(), 5);
});

test("RAM mirroring every 2 KiB", () => {
  const { nes } = runProgram(`
    LDA #$ab
    STA $0010
    LDA $0810
    STA $20
    LDA $1010
    STA $21
    LDA $1810
    STA $22
  done:
    JMP done
  `);
  assert.equal(nes.peekMemory(0x20), 0xab);
  assert.equal(nes.peekMemory(0x21), 0xab);
  assert.equal(nes.peekMemory(0x22), 0xab);
});

test("BRK vectors through IRQ handler and RTI returns", () => {
  const nes = new NES();
  const { labels } = nes.loadProgram(`
    CLI
    BRK
    NOP
    LDA #$33
    STA $10
  done:
    JMP done
    .org $8100
  handler:
    INC $11
    RTI
  `, { irqVector: 0x8100 });
  nes.runUntilPc(labels.get("done"), 10000);
  assert.equal(nes.peekMemory(0x10), 0x33);
  assert.equal(nes.peekMemory(0x11), 1);
});

test("PPU renders a known background tile to the framebuffer", () => {
  const nes = new NES();
  nes.loadProgram("loop: JMP loop", { chrRom: chrWithTile1() });
  nes.ppu.ppuWrite(0x3f00, 0x0f);
  nes.ppu.ppuWrite(0x3f01, 0x16);
  nes.ppu.ppuWrite(0x2000, 1);
  nes.ppu.cpuWrite(0, 0x80);
  nes.ppu.cpuWrite(1, 0x0a);
  nes.ppu.cpuWrite(5, 0);
  nes.ppu.cpuWrite(5, 0);
  nes.runFrames(3);
  assert.equal(nes.ppu.getIndexedPixel(0, 0), 0x16);
  assert.equal(nes.ppu.getIndexedPixel(7, 7), 0x16);
  assert.equal(nes.ppu.getIndexedPixel(8, 0), 0x0f);
  assert.notEqual(nes.ppu.getPixel(0, 0), nes.ppu.getPixel(8, 0));
});

test("PPU nametable mirroring horizontal and vertical", () => {
  const horizontal = new NES();
  horizontal.loadProgram("loop: JMP loop", { mirroring: MIRRORING.HORIZONTAL });
  horizontal.ppu.ppuWrite(0x2000, 0x11);
  assert.equal(horizontal.ppu.ppuRead(0x2400), 0x11);
  assert.equal(horizontal.ppu.ppuRead(0x2800), 0x00);
  const vertical = new NES();
  vertical.loadProgram("loop: JMP loop", { mirroring: MIRRORING.VERTICAL });
  vertical.ppu.ppuWrite(0x2000, 0x22);
  assert.equal(vertical.ppu.ppuRead(0x2800), 0x22);
  assert.equal(vertical.ppu.ppuRead(0x2400), 0x00);
});

test("PPU palette mirroring and PPUDATA buffered reads", () => {
  const nes = new NES();
  nes.loadProgram("loop: JMP loop");
  nes.ppu.ppuWrite(0x3f00, 0x2a);
  assert.equal(nes.ppu.ppuRead(0x3f10), 0x2a);
  nes.ppu.ppuWrite(0x2000, 0x5c);
  nes.ppu.cpuWrite(6, 0x20);
  nes.ppu.cpuWrite(6, 0x00);
  nes.ppu.cpuRead(7);
  assert.equal(nes.ppu.cpuRead(7), 0x5c);
});

test("PPU scroll loopy registers update t and x", () => {
  const nes = new NES();
  nes.loadProgram("loop: JMP loop");
  nes.ppu.cpuWrite(0, 0x02);
  nes.ppu.cpuWrite(5, 0x7d);
  nes.ppu.cpuWrite(5, 0x5e);
  assert.equal(nes.ppu.x, 5);
  assert.equal(nes.ppu.t & 0x1f, 15);
  assert.equal((nes.ppu.t >> 12) & 7, 6);
  assert.equal((nes.ppu.t >> 10) & 3, 2);
});

test("PPU sprite rendering 8x8 and sprite0 hit", () => {
  const nes = new NES();
  nes.loadProgram("loop: JMP loop", { chrRom: chrWithTile1() });
  nes.ppu.ppuWrite(0x3f00, 0x0f);
  nes.ppu.ppuWrite(0x3f01, 0x16);
  nes.ppu.ppuWrite(0x3f11, 0x2a);
  nes.ppu.ppuWrite(0x2000, 1);
  nes.ppu.oam[0] = 0;
  nes.ppu.oam[1] = 1;
  nes.ppu.oam[2] = 0;
  nes.ppu.oam[3] = 0;
  for (let i = 1; i < 64; i += 1) {
    nes.ppu.oam[i * 4] = 0xff;
  }
  nes.ppu.cpuWrite(0, 0x80);
  nes.ppu.cpuWrite(1, 0x1e);
  nes.ppu.cpuWrite(5, 0);
  nes.ppu.cpuWrite(5, 0);
  nes.runFrames(3);
  assert.equal(nes.ppu.getIndexedPixel(0, 1), 0x2a);
  assert.notEqual(nes.ppu.status & 0x40, 0);
});

test("PPU 8x16 sprite uses even/odd tile pair", () => {
  const nes = new NES();
  nes.loadProgram("loop: JMP loop", { chrRom: chrWithTile1() });
  nes.ppu.ppuWrite(0x3f00, 0x0f);
  nes.ppu.ppuWrite(0x3f11, 0x2a);
  nes.ppu.ppuWrite(0x3f12, 0x16);
  nes.ppu.oam[0] = 0;
  nes.ppu.oam[1] = 2;
  nes.ppu.oam[2] = 0;
  nes.ppu.oam[3] = 16;
  for (let i = 1; i < 64; i += 1) {
    nes.ppu.oam[i * 4] = 0xff;
  }
  nes.ppu.cpuWrite(0, 0xa0);
  nes.ppu.cpuWrite(1, 0x14);
  nes.runFrames(3);
  assert.equal(nes.ppu.getIndexedPixel(16, 1), 0x16);
});

test("NMI fires once per frame and increments a counter", () => {
  const nes = new NES();
  nes.loadProgram(`
    LDA #$80
    STA $2000
    LDA #$08
    STA $2001
  loop:
    JMP loop
    .org $8100
  nmi:
    INC $10
    RTI
  `, { nmiVector: 0x8100 });
  nes.runFrames(4);
  const count = nes.peekMemory(0x10);
  assert.ok(count >= 3 && count <= 5, `NMI count ${count}`);
});

test("OAM DMA copies a page and stalls the CPU", () => {
  const nes = new NES();
  const { labels } = nes.loadProgram(`
    LDX #0
  fill:
    TXA
    STA $0200,X
    INX
    BNE fill
    LDA #$02
    STA $4014
  done:
    JMP done
  `);
  nes.runUntilPc(labels.get("done"), 100000);
  assert.equal(nes.ppu.oam[0], 0);
  assert.equal(nes.ppu.oam[0x40], 0x40);
  assert.equal(nes.ppu.oam[0xff], 0xff);
  assert.equal(nes.bus.totalDmaTransfers, 1);
});

test("controller shift register reads buttons in order", () => {
  const nes = new NES();
  const { labels } = nes.loadProgram(`
    LDA #1
    STA $4016
    LDA #0
    STA $4016
    LDX #0
  readLoop:
    LDA $4016
    AND #1
    STA $20,X
    INX
    CPX #10
    BNE readLoop
  done:
    JMP done
  `);
  nes.controller1.setButtons(BUTTON.A | BUTTON.START | BUTTON.RIGHT);
  nes.runUntilPc(labels.get("done"), 10000);
  const bits = Array.from({ length: 10 }, (_, i) => nes.peekMemory(0x20 + i));
  assert.deepEqual(bits, [1, 0, 0, 1, 0, 0, 0, 1, 1, 1]);
});

test("UxROM bank switching", () => {
  const prg = new Uint8Array(0x10000);
  for (let bank = 0; bank < 4; bank += 1) {
    prg[bank * 0x4000] = 0xb0 + bank;
  }
  const code = assemble(`
    .org $c000
    LDA $8000
    STA $10
    LDA #2
    STA $8000
    LDA $8000
    STA $11
  done:
    JMP done
  `);
  prg.set(code.bytes, 3 * 0x4000);
  const base = 3 * 0x4000 + 0x3ffa;
  prg[base] = 0x00; prg[base + 1] = 0xc0;
  prg[base + 2] = 0x00; prg[base + 3] = 0xc0;
  prg[base + 4] = 0x00; prg[base + 5] = 0xc0;
  const nes = new NES();
  nes.loadROM(buildINES({ prgRom: prg, chrRom: new Uint8Array(0), mapper: 2 }));
  nes.runUntilPc(code.labels.get("done"), 10000);
  assert.equal(nes.peekMemory(0x10), 0xb0);
  assert.equal(nes.peekMemory(0x11), 0xb2);
  nes.ppu.ppuWrite(0x0010, 0x77);
  assert.equal(nes.ppu.ppuRead(0x0010), 0x77);
});

test("MMC1 serial bank switch and mirroring control", () => {
  const prg = new Uint8Array(0x10000);
  for (let bank = 0; bank < 4; bank += 1) {
    prg[bank * 0x4000] = 0xc0 + bank;
  }
  const code = assemble(`
    .org $c000
    LDA #0
    STA $8000
    LDA #1
    STA $8000
    LDA #1
    STA $8000
    LDA #1
    STA $8000
    LDA #0
    STA $8000
    LDA #0
    STA $e000
    LDA #1
    STA $e000
    LDA #0
    STA $e000
    LDA #0
    STA $e000
    LDA #0
    STA $e000
    LDA $8000
    STA $10
  done:
    JMP done
  `);
  prg.set(code.bytes, 3 * 0x4000);
  const base = 3 * 0x4000 + 0x3ffa;
  prg[base + 2] = 0x00; prg[base + 3] = 0xc0;
  const nes = new NES();
  nes.loadROM(buildINES({ prgRom: prg, chrRom: new Uint8Array(0x2000), mapper: 1 }));
  nes.runUntilPc(code.labels.get("done"), 10000);
  assert.equal(nes.peekMemory(0x10), 0xc2);
  assert.equal(nes.mapper.mirroring(), "vertical");
});

test("APU pulse channel produces non-zero samples", () => {
  const nes = new NES();
  nes.loadProgram("loop: JMP loop");
  nes.apu.write(0x4015, 0x01);
  nes.apu.write(0x4000, 0xbf);
  nes.apu.write(0x4002, 0xfd);
  nes.apu.write(0x4003, 0x00);
  nes.apu.step(40000);
  const samples = nes.drainAudioSamples();
  assert.ok(samples.length > 500);
  assert.ok(samples.some((sample) => sample > 0.01));
  assert.ok(Math.max(...samples) < 1);
});

test("APU triangle, noise and DMC produce output and status", () => {
  const nes = new NES();
  nes.loadProgram("loop: JMP loop");
  nes.apu.write(0x4015, 0x1c);
  nes.apu.write(0x4008, 0xff);
  nes.apu.write(0x400a, 0x40);
  nes.apu.write(0x400b, 0x08);
  nes.apu.write(0x400c, 0x3f);
  nes.apu.write(0x400e, 0x02);
  nes.apu.write(0x400f, 0x08);
  nes.apu.write(0x4011, 0x40);
  nes.apu.step(20000);
  const samples = nes.drainAudioSamples();
  assert.ok(samples.some((sample) => sample > 0.001));
  assert.notEqual(nes.apu.readStatus() & 0x0c, 0);
});

test("APU frame counter raises IRQ in 4-step mode", () => {
  const nes = new NES();
  nes.loadProgram("loop: JMP loop");
  nes.apu.write(0x4017, 0x00);
  nes.apu.step(40000);
  assert.equal(nes.apu.irqAsserted(), true);
  nes.apu.readStatus();
  assert.equal(nes.apu.frameIrqFlag, false);
});

test("savestate serialize/restore roundtrip is deterministic", () => {
  const nes = new NES();
  nes.loadProgram(`
  loop:
    INC $10
    LDA $10
    CLC
    ADC #$03
    STA $11
    JMP loop
  `);
  nes.runCycles(5000);
  const saved = nes.serializeToJson();
  nes.runCycles(3000);
  const expected = {
    a: nes.cpu.a,
    pc: nes.cpu.pc,
    ram10: nes.peekMemory(0x10),
    ram11: nes.peekMemory(0x11),
    cycles: nes.cpu.totalCycles,
  };
  nes.restoreFromJson(saved);
  nes.runCycles(3000);
  assert.equal(nes.cpu.a, expected.a);
  assert.equal(nes.cpu.pc, expected.pc);
  assert.equal(nes.peekMemory(0x10), expected.ram10);
  assert.equal(nes.peekMemory(0x11), expected.ram11);
  assert.equal(nes.cpu.totalCycles, expected.cycles);
});

test("savestate preserves PPU framebuffer and mapper state", () => {
  const nes = new NES();
  nes.loadProgram("loop: JMP loop", { chrRom: chrWithTile1() });
  nes.ppu.ppuWrite(0x3f00, 0x0f);
  nes.ppu.ppuWrite(0x3f01, 0x16);
  nes.ppu.ppuWrite(0x2000, 1);
  nes.ppu.cpuWrite(0, 0x80);
  nes.ppu.cpuWrite(1, 0x0a);
  nes.runFrames(3);
  const saved = nes.serialize();
  nes.ppu.ppuWrite(0x2000, 0);
  nes.runFrames(2);
  nes.restore(saved);
  assert.equal(nes.ppu.getIndexedPixel(0, 0), 0x16);
  assert.equal(nes.ppu.ppuRead(0x2000), 1);
});
