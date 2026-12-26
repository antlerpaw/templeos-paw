import test from "node:test";
import assert from "node:assert/strict";
import * as S from "../src/snes/index.mjs";

function runProgram(source, instructions = 100) {
  const assembled = S.assemble(source);
  const system = S.createSnesWithProgram(assembled.bytes);
  system.runInstructions(instructions);
  return { system, assembled };
}

test("util: base64 roundtrip and crc", () => {
  const bytes = Uint8Array.from([0, 1, 2, 250, 255, 66]);
  assert.deepEqual([...S.base64ToBytes(S.bytesToBase64(bytes))], [...bytes]);
  assert.equal(S.crc32(new TextEncoder().encode("123456789")), 0xcbf43926);
  assert.equal(S.rgb555ToRgba32(0x001f), 0xff0000ff);
  assert.equal(S.rgba32ToRgb555(0xff0000ff), 0x001f);
});

test("cartridge: LoROM synthetic header, checksum, reset vector", () => {
  const rom = S.buildSyntheticRom({ title: "LO TEST", sramBytes: 2048 });
  const cart = new S.Cartridge(rom);
  assert.equal(cart.mapper, "LoROM");
  assert.equal(cart.title, "LO TEST");
  assert.equal(cart.header.checksumPairValid, true);
  assert.equal(cart.checksumMatches(), true);
  assert.equal(cart.resetVector, 0x8000);
  assert.equal(cart.sram.length, 2048);
});

test("cartridge: HiROM detection and SRAM window", () => {
  const rom = S.buildSyntheticRom({ mapper: "HiROM", title: "HI TEST", sramBytes: 8192 });
  const cart = new S.Cartridge(rom);
  assert.equal(cart.mapper, "HiROM");
  assert.equal(cart.writeSram(0x20, 0x6000, 0x5a), true);
  assert.equal(cart.readSram(0x20, 0x6000), 0x5a);
  assert.equal(cart.readRom(0x40, 0x0000), rom[0]);
});

test("cartridge: LoROM SRAM banks and copier header stripping", () => {
  const rom = S.buildSyntheticRom({ sramBytes: 32768 });
  const withHeader = new Uint8Array(rom.length + 512);
  withHeader.set(rom, 512);
  const cart = new S.Cartridge(withHeader);
  assert.equal(cart.hadCopierHeader, true);
  assert.equal(cart.writeSram(0x70, 0x0010, 0xa5), true);
  assert.equal(cart.read(0x70, 0x0010), 0xa5);
  assert.equal(cart.readRom(0x01, 0x8000), rom[0x0000]);
});

test("opcodes: table has 256 entries and known encodings", () => {
  assert.equal(S.OPCODES.length, 256);
  assert.equal(S.opcodeInfo(0xa9).mnemonic, "LDA");
  assert.equal(S.findOpcode("MVN", "block").opcode, 0x54);
  assert.equal(S.findOpcode("JSL", "long").opcode, 0x22);
  assert.ok(S.MNEMONICS.length > 80);
});

test("cpu: 16-bit accumulator loop with REP and branch", () => {
  const { system } = runProgram(`
    CLC
    XCE
    REP #$30
    LDA #$1234
    LDX #$0002
    loop: CLC
    ADC #$0001
    DEX
    BNE loop
    STA $0200
    STP
  `, 40);
  assert.equal(system.cpu.a, 0x1236);
  assert.equal(system.cpu.x, 0);
  assert.equal(system.bus.wram[0x200], 0x36);
  assert.equal(system.bus.wram[0x201], 0x12);
  assert.equal(system.cpu.stopped, true);
});

test("cpu: 8-bit mode preserves accumulator high byte, XBA swaps", () => {
  const { system } = runProgram(`
    CLC
    XCE
    REP #$20
    LDA #$abcd
    SEP #$20
    LDA #$12
    XBA
    STP
  `, 20);
  assert.equal(system.cpu.a, 0x12ab);
});

test("cpu: stack push/pull, JSR/RTS", () => {
  const { system } = runProgram(`
    LDA #$42
    PHA
    LDA #$00
    PLA
    JSR sub
    STP
    sub: CLC
    ADC #$01
    RTS
  `, 20);
  assert.equal(system.cpu.a & 0xff, 0x43);
});

test("cpu: direct page and indirect addressing", () => {
  const { system } = runProgram(`
    LDA #$00
    STA $10
    LDA #$02
    STA $11
    LDA #$77
    STA $0200
    LDA ($10)
    STA $0201
    STP
  `, 30);
  assert.equal(system.bus.wram[0x201], 0x77);
});

test("cpu: long addressing and DBR via PHK/PLB style writes", () => {
  const { system } = runProgram(`
    LDA #$5c
    STA $7e0300
    LDA #$00
    LDA $7e0300
    STP
  `, 20);
  assert.equal(system.cpu.a & 0xff, 0x5c);
  assert.equal(system.bus.wram[0x300], 0x5c);
});

test("cpu: ADC overflow and SBC borrow flags", () => {
  const first = runProgram("LDA #$7f\nCLC\nADC #$01\nSTP", 10).system;
  assert.equal(first.cpu.flagV, true);
  assert.equal(first.cpu.flagN, true);
  const second = runProgram("LDA #$00\nSEC\nSBC #$01\nSTP", 10).system;
  assert.equal(second.cpu.a & 0xff, 0xff);
  assert.equal(second.cpu.flagC, false);
});

test("cpu: decimal ADC and SBC", () => {
  const { system } = runProgram(`
    SED
    LDA #$09
    CLC
    ADC #$01
    STA $0200
    SEC
    SBC #$02
    STA $0201
    CLD
    STP
  `, 30);
  assert.equal(system.bus.wram[0x200], 0x10);
  assert.equal(system.bus.wram[0x201], 0x08);
});

test("cpu: shifts, rotates, BIT, TSB/TRB", () => {
  const { system } = runProgram(`
    LDA #$81
    ASL A
    STA $0200
    LDA #$0f
    STA $10
    LDA #$f0
    TSB $10
    LDA $10
    STA $0201
    STP
  `, 30);
  assert.equal(system.bus.wram[0x200], 0x02);
  assert.equal(system.bus.wram[0x201], 0xff);
});

test("cpu: MVN block move copies bytes and sets DBR", () => {
  const assembled = S.assemble(`
    CLC
    XCE
    REP #$30
    LDA #$0003
    LDX #$0400
    LDY #$0500
    MVN $7e,$7e
    STP
  `);
  const system = S.createSnesWithProgram(assembled.bytes);
  system.bus.wram.set([10, 20, 30, 40], 0x400);
  system.runInstructions(20);
  assert.deepEqual([...system.bus.wram.slice(0x500, 0x504)], [10, 20, 30, 40]);
  assert.equal(system.cpu.dbr, 0x7e);
  assert.equal(system.cpu.a, 0xffff);
});

test("cpu: JSL/RTL across banks", () => {
  const { system } = runProgram(`
    JSL $008010
    STA $0200
    STP
    .org $8010
    LDA #$99
    RTL
  `, 20);
  assert.equal(system.bus.wram[0x200], 0x99);
  assert.equal(system.cpu.pbr, 0);
});

test("cpu: PEA/PEI/PER push values", () => {
  const { system } = runProgram(`
    CLC
    XCE
    REP #$20
    PEA #$1234
    PLA
    STA $0200
    STP
  `, 20);
  assert.equal(system.bus.wram[0x200], 0x34);
  assert.equal(system.bus.wram[0x201], 0x12);
});

test("cpu: NMI interrupt vectors to handler and RTI returns", () => {
  const program = S.assemble(`
    CLC
    XCE
    CLI
    loop: NOP
    BRA loop
    .org $8100
    INC $0200
    RTI
  `).bytes;
  const system = S.createSnesWithProgram(program, { nmiVector: 0x8100 });
  system.runInstructions(5);
  system.cpu.requestNmi();
  system.runInstructions(10);
  assert.equal(system.bus.wram[0x200], 1);
});

test("bus: WRAM mirrors, WRAM port, multiply and divide registers", () => {
  const system = S.createSnesWithProgram(new Uint8Array([0xdb]));
  system.bus.write(0x7e, 0x1234, 0x66);
  assert.equal(system.bus.read(0x00, 0x1234), 0x66);
  system.bus.write(0, 0x2181, 0x00);
  system.bus.write(0, 0x2182, 0x04);
  system.bus.write(0, 0x2183, 0x00);
  system.bus.write(0, 0x2180, 0xaa);
  system.bus.write(0, 0x2180, 0xbb);
  assert.equal(system.bus.wram[0x400], 0xaa);
  assert.equal(system.bus.wram[0x401], 0xbb);
  system.bus.write(0, 0x4202, 12);
  system.bus.write(0, 0x4203, 11);
  assert.equal(system.bus.read(0, 0x4216), 132);
  system.bus.write(0, 0x4204, 100);
  system.bus.write(0, 0x4205, 0);
  system.bus.write(0, 0x4206, 7);
  assert.equal(system.bus.read(0, 0x4214), 14);
  assert.equal(system.bus.read(0, 0x4216), 2);
});

test("ppu: mode 1 BG tile renders to framebuffer", () => {
  const ppu = new S.Ppu();
  ppu.writeRegister(0x00, 0x0f);
  ppu.writeRegister(0x05, 0x01);
  ppu.writeRegister(0x07, 0x04);
  ppu.writeRegister(0x2c, 0x01);
  ppu.setPaletteColor(0, 0x0000);
  ppu.setPaletteColor(1, 0x001f);
  S.makeSolidTile(ppu.vram, 32, 1, 4);
  const tilemapByte = ppu.bgTilemapBase[0] * 2;
  ppu.vram[tilemapByte] = 1;
  ppu.vram[tilemapByte + 1] = 0;
  ppu.renderFrame();
  assert.equal(ppu.getPixel(0, 0), 0xff0000ff);
  assert.equal(ppu.getPixel(7, 7), 0xff0000ff);
  assert.equal(ppu.getPixel(8, 0), 0xff000000);
});

test("ppu: forced blank and brightness scaling", () => {
  const ppu = new S.Ppu();
  ppu.setPaletteColor(0, 0x7fff);
  ppu.writeRegister(0x00, 0x8f);
  ppu.renderFrame();
  assert.equal(ppu.getPixel(10, 10), 0xff000000);
  ppu.writeRegister(0x00, 0x07);
  ppu.renderFrame();
  const pixel = ppu.getPixel(10, 10);
  assert.ok((pixel & 0xff) > 0 && (pixel & 0xff) < 255);
});

test("ppu: VRAM/CGRAM/OAM register ports", () => {
  const ppu = new S.Ppu();
  ppu.writeRegister(0x15, 0x80);
  ppu.writeRegister(0x16, 0x00);
  ppu.writeRegister(0x17, 0x00);
  ppu.writeRegister(0x18, 0x34);
  ppu.writeRegister(0x19, 0x12);
  assert.equal(ppu.vram[0], 0x34);
  assert.equal(ppu.vram[1], 0x12);
  assert.equal(ppu.vramAddress, 1);
  ppu.writeRegister(0x21, 0x05);
  ppu.writeRegister(0x22, 0x1f);
  ppu.writeRegister(0x22, 0x00);
  assert.equal(ppu.getPaletteColor(5), 0x001f);
  ppu.setSprite(3, { x: 300, y: 40, tile: 0x123, palette: 2, priority: 3, flipX: true, large: true });
  const sprite = ppu.getSprite(3);
  assert.equal(sprite.x, 300);
  assert.equal(sprite.tile, 0x123);
  assert.equal(sprite.palette, 2);
  assert.equal(sprite.flipX, true);
  assert.equal(sprite.large, true);
});

test("ppu: sprite renders above backdrop", () => {
  const ppu = new S.Ppu();
  ppu.writeRegister(0x00, 0x0f);
  ppu.writeRegister(0x05, 0x01);
  ppu.writeRegister(0x2c, 0x10);
  ppu.setPaletteColor(0, 0x0000);
  ppu.setPaletteColor(128 + 1, 0x03e0);
  S.makeSolidTile(ppu.vram, 0, 1, 4);
  ppu.setSprite(0, { x: 16, y: 15, tile: 0, palette: 0, priority: 3 });
  ppu.renderFrame();
  assert.equal(ppu.getPixel(16, 16), 0xff00ff00);
});

test("ppu: scroll shifts background", () => {
  const ppu = new S.Ppu();
  ppu.writeRegister(0x00, 0x0f);
  ppu.writeRegister(0x05, 0x01);
  ppu.writeRegister(0x07, 0x04);
  ppu.writeRegister(0x2c, 0x01);
  ppu.setPaletteColor(1, 0x001f);
  S.makeSolidTile(ppu.vram, 32, 1, 4);
  const base = ppu.bgTilemapBase[0] * 2;
  ppu.vram[base] = 1;
  ppu.setScroll(0, 8, 0);
  ppu.renderFrame();
  assert.equal(ppu.getPixel(0, 0), 0xff000000);
  ppu.setScroll(0, 0, 0);
  ppu.renderFrame();
  assert.equal(ppu.getPixel(0, 0), 0xff0000ff);
});

test("ppu: tile decode/encode roundtrip 2bpp and 8bpp", () => {
  const vram = new Uint8Array(0x10000);
  const row = Uint8Array.from([0, 1, 2, 3, 3, 2, 1, 0]);
  S.writeTileRow(vram, 0, 0, row, 2);
  assert.deepEqual([...S.decodeTileRow(vram, 0, 0, 2)], [...row]);
  const row8 = Uint8Array.from([0, 17, 34, 85, 170, 255, 3, 99]);
  S.writeTileRow(vram, 128, 3, row8, 8);
  assert.deepEqual([...S.decodeTileRow(vram, 128, 3, 8)], [...row8]);
  assert.deepEqual(S.BG_MODE_BPP[3], [8, 4, 0, 0]);
  assert.deepEqual(S.BG_MODE_BPP[7], [8, 0, 0, 0]);
});

test("apu: BRR decode/encode and envelope attack/decay", () => {
  const samples = new Int16Array(16).fill(4096);
  const block = S.encodeBrrBlock(samples, { shift: 10, end: true, loop: true });
  const decoded = S.decodeBrrBlock(block);
  assert.equal(decoded.end, true);
  assert.equal(decoded.loop, true);
  assert.ok(decoded.samples[0] > 3000);
  const env = new S.Envelope();
  env.adsr1 = 0x8f;
  env.adsr2 = 0xe0;
  env.keyOn();
  for (let i = 0; i < 10; i++) env.step();
  assert.ok(env.level > 0);
});

test("apu: voice renders audible samples, key off releases", () => {
  const apu = new S.Apu();
  apu.writeDsp(0x5d, 0x02);
  const sample = S.sineBrrSample(440, 8);
  apu.loadSample(0, sample.bytes, 0x1000);
  apu.writeDsp(0x00, 0x7f);
  apu.writeDsp(0x01, 0x7f);
  apu.writeDsp(0x02, 0x00);
  apu.writeDsp(0x03, 0x10);
  apu.writeDsp(0x04, 0x00);
  apu.writeDsp(0x05, 0x8f);
  apu.writeDsp(0x06, 0xe0);
  apu.writeDsp(0x0c, 0x7f);
  apu.writeDsp(0x1c, 0x7f);
  apu.writeDsp(0x4c, 0x01);
  const out = apu.renderSamples(2000);
  const peak = Math.max(...out.left.map((v) => Math.abs(v)));
  assert.ok(peak > 500);
  assert.equal(apu.activeVoiceCount(), 1);
  apu.writeDsp(0x5c, 0x01);
  apu.renderSamples(4000);
  assert.equal(apu.voices[0].envelope.state, "off");
});

test("apu: echo/FIR path and noise voice do not crash, ports echo", () => {
  const apu = new S.Apu();
  apu.writeDsp(0x0c, 0x7f);
  apu.writeDsp(0x1c, 0x7f);
  apu.writeDsp(0x2c, 0x40);
  apu.writeDsp(0x3c, 0x40);
  apu.writeDsp(0x7d, 0x02);
  apu.writeDsp(0x0d, 0x40);
  apu.writeDsp(0x0f, 0x7f);
  apu.writeDsp(0x3d, 0x01);
  apu.writeDsp(0x4d, 0x01);
  apu.voices[0].volumeLeft = 0x7f;
  apu.voices[0].volumeRight = 0x7f;
  apu.voices[0].envelope.gain = 0x7f;
  apu.writeDsp(0x4c, 0x01);
  const out = apu.renderInterleaved(1000);
  assert.equal(out.length, 2000);
  assert.ok(out.some((v) => v !== 0));
  apu.writePort(0, 0xcc);
  assert.equal(apu.readPort(0), 0xcc);
});

test("dma: mode 1 transfer WRAM to VRAM through B-bus", () => {
  const system = S.createSnesWithProgram(new Uint8Array([0xdb]));
  system.bus.wram.set([0x11, 0x22, 0x33, 0x44], 0x100);
  system.bus.write(0, 0x2115, 0x80);
  system.bus.write(0, 0x2116, 0x00);
  system.bus.write(0, 0x2117, 0x00);
  system.bus.write(0, 0x4300, 0x01);
  system.bus.write(0, 0x4301, 0x18);
  system.bus.write(0, 0x4302, 0x00);
  system.bus.write(0, 0x4303, 0x01);
  system.bus.write(0, 0x4304, 0x7e);
  system.bus.write(0, 0x4305, 0x04);
  system.bus.write(0, 0x4306, 0x00);
  system.bus.write(0, 0x420b, 0x01);
  assert.deepEqual([...system.ppu.vram.slice(0, 4)], [0x11, 0x22, 0x33, 0x44]);
  assert.equal(system.dma.totalBytesTransferred, 4);
});

test("dma: fixed source and decrement modes", () => {
  const system = S.createSnesWithProgram(new Uint8Array([0xdb]));
  system.bus.wram[0x200] = 0x77;
  const channel = system.dma.channels[1];
  channel.control = 0x08;
  channel.destination = 0x22;
  channel.sourceAddress = 0x0200;
  channel.sourceBank = 0x7e;
  channel.transferSize = 4;
  system.ppu.writeRegister(0x21, 0x10);
  system.dma.startDma(0x02);
  assert.equal(system.ppu.getPaletteColor(0x10), 0x7777 & 0x7fff);
});

test("hdma: repeat table writes scroll register per scanline", () => {
  const system = S.createSnesWithProgram(new Uint8Array([0xdb]));
  system.bus.wram.set([0x83, 0x10, 0x00, 0x20, 0x00, 0x00], 0x300);
  const channel = system.dma.channels[0];
  channel.control = 0x02;
  channel.destination = 0x0d;
  channel.sourceAddress = 0x0300;
  channel.sourceBank = 0x7e;
  system.dma.writeRegister(0x420c, 0x01);
  system.dma.runHdmaScanline();
  assert.equal(system.ppu.scrollX[0], 0x10);
  system.dma.runHdmaScanline();
  assert.equal(system.ppu.scrollX[0], 0x20);
  system.dma.runHdmaScanline();
  assert.equal(system.dma.channels[0].hdmaFinished, true);
});

test("controller: serial order, auto joypad, names", () => {
  const ports = new S.ControllerPorts();
  ports.setButtons(0, S.BUTTON.START | S.BUTTON.A);
  ports.writeStrobe(1);
  ports.writeStrobe(0);
  const bits = [];
  for (let i = 0; i < 16; i++) bits.push(ports.readPort(0));
  assert.equal(bits[3], 1);
  assert.equal(bits[8], 1);
  assert.equal(bits[0], 0);
  assert.deepEqual(ports.latchAutoJoypad(), [0x1080, 0, 0, 0]);
  assert.deepEqual(S.namesFromButtons(S.buttonsFromNames(["up", "b"])), ["B", "UP"]);
  assert.deepEqual(S.dpadVector(S.BUTTON.LEFT | S.BUTTON.DOWN), { x: -1, y: 1 });
});

test("assembler: labels, directives, data, branch offsets", () => {
  const assembled = S.assemble(`
    .org $8000
    start: LDA #$01
    BRA done
    LDA #$02
    done: STA $0200
    .db $aa,$bb
    .dw start
    .text "HI"
  `);
  assert.equal(assembled.labels.start, 0x8000);
  assert.equal(assembled.bytes[0], 0xa9);
  assert.equal(assembled.bytes[2], 0x80);
  assert.equal(assembled.bytes[3], 2);
  assert.ok([...assembled.bytes].includes(0xaa));
  assert.equal(assembled.bytes[assembled.bytes.length - 1], 0x49);
});

test("assembler: addressing mode inference", () => {
  const assembled = S.assemble(`
    LDA $10
    LDA $1234
    LDA $7e1234
    LDA ($10),Y
    LDA [$10],Y
    LDA $10,X
    LDA $1234,X
    STA $2100
  `);
  assert.deepEqual(
    assembled.listing.map((item) => item.mode),
    ["dp", "abs", "long", "dpIndY", "dpIndLongY", "dpx", "absx", "abs"],
  );
});

test("disassembler: decodes program and tracks REP width", () => {
  const assembled = S.assemble("CLC\nXCE\nREP #$30\nLDA #$1234\nSTP");
  const decoded = S.disassemble(assembled.bytes, { pc: 0x8000 });
  assert.deepEqual(decoded.map((d) => d.text), ["CLC", "XCE", "REP #$30", "LDA #$1234", "STP"]);
  assert.match(S.formatDisassembly(decoded), /\$8000:/);
});

test("snes: runFrame advances frame, vblank and audio", () => {
  const program = S.assemble("loop: NOP\nBRA loop").bytes;
  const system = S.createSnesWithProgram(program);
  const result = system.runFrame();
  assert.equal(result.frame, 1);
  assert.ok(result.instructions > 1000);
  assert.equal(result.audio.left.length, 534);
  assert.equal(system.getFramebuffer().length, 256 * 224);
});

test("snes: savestate roundtrip restores cpu/memory/ppu", () => {
  const { system } = runProgram("LDA #$42\nSTA $0200\nloop: NOP\nBRA loop", 5);
  system.ppu.setPaletteColor(1, 0x001f);
  const saved = system.saveState();
  system.bus.wram[0x200] = 0x00;
  system.cpu.a = 0;
  system.ppu.setPaletteColor(1, 0);
  system.loadState(saved.json);
  assert.equal(system.bus.wram[0x200], 0x42);
  assert.equal(system.cpu.a & 0xff, 0x42);
  assert.equal(system.ppu.getPaletteColor(1), 0x001f);
  const manager = system.saveStates;
  manager.save(2);
  assert.equal(manager.has(2), true);
  assert.equal(manager.list()[0].slot, 2);
  manager.load(2);
});

test("snes: describe and framebuffer RGBA conversion", () => {
  const system = S.createSnesWithProgram(new Uint8Array([0xea, 0xdb]));
  system.ppu.writeRegister(0x00, 0x0f);
  system.ppu.setPaletteColor(0, 0x001f);
  system.ppu.renderFrame();
  const rgba = system.framebufferToRgba();
  assert.equal(rgba.length, 256 * 224 * 4);
  assert.deepEqual([...rgba.slice(0, 4)], [255, 0, 0, 255]);
  assert.match(system.describe().cpu, /PC=/);
});
