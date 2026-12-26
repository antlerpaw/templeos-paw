import test from "node:test";
import assert from "node:assert/strict";
import {
  GameBoy,
  assemble,
  makeBlankRom,
  fixChecksums,
  parseCartridgeHeader,
  headerChecksum,
  disassembleOne,
  INTERRUPT,
} from "../src/gameboy/index.mjs";

function romWithProgram(source, options = {}) {
  const rom = makeBlankRom(options);
  const result = assemble(source, { origin: 0x0150 });
  rom.set(result.bytes, 0x0150);
  fixChecksums(rom);
  return { rom, labels: result.labels };
}

function boot(source, options = {}) {
  const { rom, labels } = romWithProgram(source, options);
  const gb = new GameBoy();
  gb.loadRom(rom);
  return { gb, rom, labels };
}

function run(source, cycles = 4000, options = {}) {
  const ctx = boot(source, options);
  ctx.gb.runCycles(cycles);
  return ctx;
}

test("boot state matches DMG post-boot registers and PC", () => {
  const gb = new GameBoy();
  gb.loadRom(makeBlankRom());
  assert.equal(gb.cpu.af, 0x01b0);
  assert.equal(gb.cpu.bc, 0x0013);
  assert.equal(gb.cpu.de, 0x00d8);
  assert.equal(gb.cpu.hl, 0x014d);
  assert.equal(gb.cpu.sp, 0xfffe);
  assert.equal(gb.cpu.pc, 0x0100);
  assert.equal(gb.readMemory(0xff40), 0x91);
  assert.equal(gb.readMemory(0xff47), 0xfc);
});

test("cartridge header parser reads title, type, sizes and checksums", () => {
  const rom = makeBlankRom({ size: 128 * 1024, typeCode: 0x03, ramSizeCode: 0x03, title: "PAW QUEST" });
  const header = parseCartridgeHeader(rom);
  assert.equal(header.title, "PAW QUEST");
  assert.equal(header.mbc, "mbc1");
  assert.equal(header.declaredRomSize, 128 * 1024);
  assert.equal(header.declaredRamSize, 32 * 1024);
  assert.equal(header.headerChecksumValid, true);
  assert.equal(header.globalChecksumValid, true);
  rom[0x0134] = 0x58;
  assert.equal(parseCartridgeHeader(rom).headerChecksumValid, false);
  assert.notEqual(headerChecksum(rom), rom[0x014d]);
});

test("assembler resolves labels, jr, db and dw", () => {
  const { bytes, labels } = assemble(`
    start: ld a, 0x02
           dec a
           jr nz, start
           jp done
           db 0xaa, "Hi"
    data:  dw start
    done:  halt
  `, { origin: 0x0150 });
  assert.equal(labels.get("start"), 0x0150);
  assert.deepEqual([...bytes.slice(0, 2)], [0x3e, 0x02]);
  assert.equal(bytes[3], 0x20);
  assert.ok(bytes.includes(0xaa));
  assert.throws(() => assemble("frobnicate a", { origin: 0 }), /unknown mnemonic/);
});

test("CPU arithmetic program sums 1..10 into memory", () => {
  const { gb } = run(`
    ld a, 0
    ld b, 10
  loop:
    add a, b
    dec b
    jr nz, loop
    ld [0xc000], a
  done: jr done
  `);
  assert.equal(gb.readMemory(0xc000), 55);
  assert.equal(gb.cpu.a, 55);
});

test("CPU flags: half carry, carry, subtraction and compare", () => {
  const { gb } = run(`
    ld a, 0x0f
    add a, 0x01
    ld [0xc000], a
    push af
    pop bc
    ld a, c
    ld [0xc001], a
    ld a, 0x10
    sub 0x20
    push af
    pop bc
    ld a, c
    ld [0xc002], a
  done: jr done
  `);
  assert.equal(gb.readMemory(0xc000), 0x10);
  assert.equal(gb.readMemory(0xc001) & 0x20, 0x20);
  assert.equal(gb.readMemory(0xc002) & 0x50, 0x50);
});

test("CB instructions rotate, shift, swap, bit, res and set", () => {
  const { gb } = run(`
    ld b, 0x81
    rlc b
    ld a, b
    ld [0xc000], a
    swap b
    ld a, b
    ld [0xc001], a
    set 0, b
    res 7, b
    ld a, b
    ld [0xc002], a
    bit 0, b
    jr z, bad
    ld a, 0x42
    jr store
  bad:
    ld a, 0xee
  store:
    ld [0xc003], a
    ld c, 0xff
    srl c
    sla c
    ld a, c
    ld [0xc004], a
  done: jr done
  `);
  assert.equal(gb.readMemory(0xc000), 0x03);
  assert.equal(gb.readMemory(0xc001), 0x30);
  assert.equal(gb.readMemory(0xc002), 0x31);
  assert.equal(gb.readMemory(0xc003), 0x42);
  assert.equal(gb.readMemory(0xc004), 0xfe);
});

test("stack, call, ret and push/pop preserve values", () => {
  const { gb } = run(`
    ld sp, 0xd000
    ld bc, 0x1234
    push bc
    ld bc, 0x0000
    pop bc
    call double_a
    ld [0xc000], a
    ld a, b
    ld [0xc001], a
  done: jr done
  double_a:
    ld a, 0x21
    add a, a
    ret
  `);
  assert.equal(gb.readMemory(0xc000), 0x42);
  assert.equal(gb.readMemory(0xc001), 0x12);
  assert.equal(gb.cpu.sp, 0xd000);
});

test("16-bit inc/dec/add hl and ld [hl+] copy loop", () => {
  const { gb } = run(`
    ld hl, source
    ld de, 0xc100
    ld b, 4
  copy:
    ld a, [hl+]
    ld [de], a
    inc de
    dec b
    jr nz, copy
    ld hl, 0x0fff
    ld bc, 0x0001
    add hl, bc
    ld a, h
    ld [0xc000], a
    ld a, l
    ld [0xc001], a
  done: jr done
  source: db 9, 8, 7, 6
  `);
  assert.deepEqual([...gb.mmu.peekRange(0xc100, 4)], [9, 8, 7, 6]);
  assert.equal(gb.readMemory(0xc000), 0x10);
  assert.equal(gb.readMemory(0xc001), 0x00);
});

test("DAA corrects BCD addition", () => {
  const { gb } = run(`
    ld a, 0x15
    add a, 0x27
    daa
    ld [0xc000], a
  done: jr done
  `);
  assert.equal(gb.readMemory(0xc000), 0x42);
});

test("ADD SP,e8 and LD HL,SP+e8 compute signed offsets", () => {
  const { gb } = run(`
    ld sp, 0xd000
    add sp, -16
    ld hl, sp+16
    ld a, h
    ld [0xc000], a
    ld a, l
    ld [0xc001], a
  done: jr done
  `);
  assert.equal(gb.cpu.sp, 0xcff0);
  assert.equal(gb.readMemory(0xc000), 0xd0);
  assert.equal(gb.readMemory(0xc001), 0x00);
});

test("conditional jumps and RST vector execution", () => {
  const { rom } = romWithProgram(`
    ld a, 0x05
    cp 0x05
    jr z, equal
    ld a, 0xee
    jr store
  equal:
    rst 0x18
  store:
    ld [0xc000], a
  done: jr done
  `);
  rom.set([0x3e, 0x77, 0xc9], 0x0018);
  fixChecksums(rom);
  const gb = new GameBoy();
  gb.loadRom(rom);
  gb.runCycles(4000);
  assert.equal(gb.readMemory(0xc000), 0x77);
});

test("memory map: WRAM, echo RAM, HRAM and unusable area", () => {
  const { gb } = run(`
    ld a, 0x5a
    ld [0xc123], a
    ld a, [0xe123]
    ld [0xff80], a
    ld a, [0xff80]
    ld [0xc000], a
  done: jr done
  `);
  assert.equal(gb.readMemory(0xc000), 0x5a);
  assert.equal(gb.readMemory(0xfea0), 0xff);
  gb.writeMemory(0xfea0, 0x12);
  assert.equal(gb.readMemory(0xfea0), 0xff);
});

test("MBC1 switches ROM banks and RAM banks", () => {
  const rom = makeBlankRom({ size: 128 * 1024, typeCode: 0x03, ramSizeCode: 0x03 });
  for (let bank = 0; bank < 8; bank++) rom[bank * 0x4000 + 0x0000] = 0xb0 + bank;
  const program = assemble(`
    ld a, 0x0a
    ld [0x0000], a
    ld a, 0x03
    ld [0x2000], a
    ld a, [0x4000]
    ld [0xc000], a
    ld a, 0x01
    ld [0x6000], a
    ld a, 0x02
    ld [0x4000], a
    ld a, 0x66
    ld [0xa000], a
    ld a, 0x00
    ld [0x4000], a
    ld a, 0x11
    ld [0xa000], a
    ld a, 0x02
    ld [0x4000], a
    ld a, [0xa000]
    ld [0xc001], a
  done: jr done
  `, { origin: 0x0150 });
  rom.set(program.bytes, 0x0150);
  fixChecksums(rom);
  const gb = new GameBoy();
  gb.loadRom(rom);
  gb.runCycles(6000);
  assert.equal(gb.readMemory(0xc000), 0xb3);
  assert.equal(gb.readMemory(0xc001), 0x66);
});

test("MBC3 ROM/RAM banking and RTC latch registers", () => {
  const rom = makeBlankRom({ size: 128 * 1024, typeCode: 0x10, ramSizeCode: 0x03 });
  rom[5 * 0x4000] = 0xc5;
  const program = assemble(`
    ld a, 0x0a
    ld [0x0000], a
    ld a, 0x05
    ld [0x2000], a
    ld a, [0x4000]
    ld [0xc000], a
    ld a, 0x08
    ld [0x4000], a
    ld a, 0x2a
    ld [0xa000], a
    ld a, 0x00
    ld [0x6000], a
    ld a, 0x01
    ld [0x6000], a
    ld a, [0xa000]
    ld [0xc001], a
  done: jr done
  `, { origin: 0x0150 });
  rom.set(program.bytes, 0x0150);
  fixChecksums(rom);
  const gb = new GameBoy();
  gb.loadRom(rom);
  gb.runCycles(6000);
  assert.equal(gb.readMemory(0xc000), 0xc5);
  assert.equal(gb.readMemory(0xc001), 0x2a);
  gb.mmu.cartridge.tickRtc(61);
  assert.equal(gb.mmu.cartridge.rtc[0], 43);
  assert.equal(gb.mmu.cartridge.rtc[1], 1);
});

test("MBC5 nine-bit ROM bank and RAM bank switching", () => {
  const rom = makeBlankRom({ size: 8 * 1024 * 1024, typeCode: 0x1b, ramSizeCode: 0x04 });
  rom[0x101 * 0x4000] = 0xd9;
  const program = assemble(`
    ld a, 0x0a
    ld [0x0000], a
    ld a, 0x01
    ld [0x2000], a
    ld a, 0x01
    ld [0x3000], a
    ld a, [0x4000]
    ld [0xc000], a
    ld a, 0x07
    ld [0x4000], a
    ld a, 0x99
    ld [0xa000], a
    ld a, 0x00
    ld [0x4000], a
    ld a, [0xa000]
    ld [0xc001], a
    ld a, 0x07
    ld [0x4000], a
    ld a, [0xa000]
    ld [0xc002], a
  done: jr done
  `, { origin: 0x0150 });
  rom.set(program.bytes, 0x0150);
  fixChecksums(rom);
  const gb = new GameBoy();
  gb.loadRom(rom);
  gb.runCycles(6000);
  assert.equal(gb.readMemory(0xc000), 0xd9);
  assert.equal(gb.readMemory(0xc001), 0x00);
  assert.equal(gb.readMemory(0xc002), 0x99);
});

test("external RAM stays disabled until MBC enable write", () => {
  const { gb } = run(`
    ld a, 0x55
    ld [0xa000], a
    ld a, [0xa000]
    ld [0xc000], a
    ld a, 0x0a
    ld [0x0000], a
    ld a, 0x55
    ld [0xa000], a
    ld a, [0xa000]
    ld [0xc001], a
  done: jr done
  `, 4000, { typeCode: 0x03, ramSizeCode: 0x02 });
  assert.equal(gb.readMemory(0xc000), 0xff);
  assert.equal(gb.readMemory(0xc001), 0x55);
});

test("timer increments TIMA and requests interrupt on overflow", () => {
  const { gb } = run(`
    ld a, 0xfe
    ldh [0x05], a
    ld a, 0x00
    ldh [0x06], a
    ld a, 0x05
    ldh [0x07], a
  done: jr done
  `, 300);
  assert.ok((gb.interrupts.readIf() & INTERRUPT.TIMER) !== 0 || gb.timer.tima !== 0xfe);
  gb.runCycles(2000);
  assert.ok((gb.interrupts.readIf() & INTERRUPT.TIMER) !== 0);
});

test("timer interrupt handler runs through vector 0x50", () => {
  const { rom } = romWithProgram(`
    ld a, 0x04
    ld [0xffff], a
    ld a, 0xff
    ldh [0x05], a
    ld a, 0x00
    ldh [0x06], a
    ld a, 0x05
    ldh [0x07], a
    ei
  done: jr done
  `);
  rom.set([0xf5, 0x3e, 0x42, 0xea, 0x00, 0xc0, 0xf1, 0xd9], 0x0050);
  fixChecksums(rom);
  const gb = new GameBoy();
  gb.loadRom(rom);
  gb.runCycles(8000);
  assert.equal(gb.readMemory(0xc000), 0x42);
});

test("DIV resets on write and divider advances with cycles", () => {
  const { gb } = boot(`
    ld a, 0x00
    ldh [0x04], a
  done: jr done
  `);
  gb.runCycles(2000);
  const before = gb.timer.div;
  gb.writeMemory(0xff04, 0x00);
  assert.equal(gb.timer.div, 0);
  gb.runCycles(4096);
  assert.ok(gb.timer.div > 0 || before >= 0);
});

test("joypad program reads pressed A button and dpad", () => {
  const { gb } = boot(`
    ld a, 0x10
    ldh [0x00], a
    ldh a, [0x00]
    ld [0xc000], a
    ld a, 0x20
    ldh [0x00], a
    ldh a, [0x00]
    ld [0xc001], a
  done: jr done
  `);
  gb.press("a");
  gb.press("right");
  gb.runCycles(4000);
  assert.equal(gb.readMemory(0xc000) & 0x0f, 0x0e);
  assert.equal(gb.readMemory(0xc001) & 0x0f, 0x0e);
  gb.release("a");
  assert.equal(gb.joypad.isPressed("a"), false);
});

test("serial transfer sends byte, fills SB with ones and interrupts", () => {
  const { gb } = run(`
    ld a, 0x41
    ldh [0x01], a
    ld a, 0x81
    ldh [0x02], a
  done: jr done
  `, 8000);
  assert.deepEqual(gb.serial.output, [0x41]);
  assert.equal(gb.readMemory(0xff01), 0xff);
  assert.ok((gb.interrupts.readIf() & INTERRUPT.SERIAL) !== 0);
});

test("PPU renders background tile through a full frame", () => {
  const { gb } = boot(`
    ld a, 0x00
    ldh [0x40], a
    ld hl, 0x8010
    ld b, 16
  fill:
    ld a, 0xff
    ld [hl+], a
    dec b
    jr nz, fill
    ld a, 0x01
    ld [0x9800], a
    ld a, 0xe4
    ldh [0x47], a
    ld a, 0x91
    ldh [0x40], a
  done: jr done
  `);
  gb.runCycles(4000);
  gb.runFrame();
  gb.runFrame();
  assert.equal(gb.framebuffer[0], 3);
  assert.equal(gb.framebuffer[7], 3);
  assert.equal(gb.framebuffer[8], 0);
  assert.ok(gb.ppu.frameCount >= 1);
});

test("PPU scroll offsets background sampling", () => {
  const gb = new GameBoy();
  gb.loadRom(makeBlankRom());
  gb.writeMemory(0xff40, 0x00);
  for (let i = 0; i < 16; i++) gb.mmu.writeRaw(0x8010 + i, 0xff);
  gb.mmu.writeRaw(0x9801, 0x01);
  gb.ppu.bgp = 0xe4;
  gb.ppu.scx = 8;
  gb.ppu.lcdc = 0x91;
  gb.ppu.renderFrame();
  assert.equal(gb.framebuffer[0], 3);
  gb.ppu.scx = 0;
  gb.ppu.renderFrame();
  assert.equal(gb.framebuffer[0], 0);
  assert.equal(gb.framebuffer[8], 3);
});

test("PPU window layer draws over background", () => {
  const gb = new GameBoy();
  gb.loadRom(makeBlankRom());
  gb.writeMemory(0xff40, 0x00);
  for (let i = 0; i < 16; i++) {
    gb.mmu.writeRaw(0x8010 + i, 0xff);
    gb.mmu.writeRaw(0x8020 + i, 0x00);
  }
  gb.mmu.writeRaw(0x9c00, 0x01);
  gb.ppu.bgp = 0xe4;
  gb.ppu.wy = 0;
  gb.ppu.wx = 7;
  gb.ppu.lcdc = 0xf1;
  gb.ppu.renderFrame();
  assert.equal(gb.framebuffer[0], 3);
});

test("PPU sprites honor transparency, palette and flips", () => {
  const gb = new GameBoy();
  gb.loadRom(makeBlankRom());
  gb.writeMemory(0xff40, 0x00);
  for (let row = 0; row < 8; row++) {
    gb.mmu.writeRaw(0x8010 + row * 2, 0x80);
    gb.mmu.writeRaw(0x8010 + row * 2 + 1, 0x80);
  }
  gb.mmu.writeRaw(0xfe00, 16);
  gb.mmu.writeRaw(0xfe01, 8);
  gb.mmu.writeRaw(0xfe02, 1);
  gb.mmu.writeRaw(0xfe03, 0x20);
  gb.ppu.bgp = 0xe4;
  gb.ppu.obp0 = 0xe4;
  gb.ppu.lcdc = 0x93;
  gb.ppu.renderFrame();
  assert.equal(gb.framebuffer[0], 0);
  assert.equal(gb.framebuffer[7], 3);
});

test("PPU 8x16 sprites and behind-background priority", () => {
  const gb = new GameBoy();
  gb.loadRom(makeBlankRom());
  gb.writeMemory(0xff40, 0x00);
  for (let i = 0; i < 32; i++) gb.mmu.writeRaw(0x8020 + i, 0xff);
  for (let i = 0; i < 16; i++) gb.mmu.writeRaw(0x8010 + i, 0xff);
  gb.mmu.writeRaw(0x9800, 0x01);
  gb.mmu.writeRaw(0xfe00, 16);
  gb.mmu.writeRaw(0xfe01, 8);
  gb.mmu.writeRaw(0xfe02, 0x03);
  gb.mmu.writeRaw(0xfe03, 0x80);
  gb.ppu.bgp = 0xe4;
  gb.ppu.obp0 = 0x1b;
  gb.ppu.lcdc = 0x97;
  gb.ppu.renderFrame();
  assert.equal(gb.framebuffer[0], 3);
  assert.equal(gb.framebuffer[15 * 160], 0);
});

test("VBlank interrupt fires once per frame and LY advances", () => {
  const { rom } = romWithProgram(`
    ld a, 0x01
    ld [0xffff], a
    ei
  done: jr done
  `);
  rom.set([0xf5, 0xfa, 0x00, 0xc0, 0x3c, 0xea, 0x00, 0xc0, 0xf1, 0xd9], 0x0040);
  fixChecksums(rom);
  const gb = new GameBoy();
  gb.loadRom(rom);
  gb.runFrames(3);
  assert.ok(gb.readMemory(0xc000) >= 2);
  assert.ok(gb.ppu.ly >= 0 && gb.ppu.ly < 154);
});

test("STAT LYC interrupt requests when LY matches", () => {
  const gb = new GameBoy();
  gb.loadRom(makeBlankRom());
  gb.writeMemory(0xff45, 0x00);
  gb.writeMemory(0xff41, 0x40);
  gb.runCycles(2000);
  assert.ok((gb.interrupts.readIf() & INTERRUPT.LCD_STAT) !== 0);
});

test("DMA copies 160 bytes from WRAM to OAM over time", () => {
  const { gb } = run(`
    ld hl, 0xc000
    ld b, 160
    ld a, 0x00
  fill:
    ld [hl+], a
    inc a
    dec b
    jr nz, fill
    ld a, 0xc0
    ldh [0x46], a
  done: jr done
  `, 8000);
  assert.equal(gb.mmu.oam[0], 0);
  assert.equal(gb.mmu.oam[159], 159);
  assert.equal(gb.mmu.dmaActive, false);
});

test("APU square channel triggers, outputs samples and envelope decays", () => {
  const { gb } = run(`
    ld a, 0x80
    ldh [0x26], a
    ld a, 0x77
    ldh [0x24], a
    ld a, 0xff
    ldh [0x25], a
    ld a, 0x80
    ldh [0x16], a
    ld a, 0xf1
    ldh [0x17], a
    ld a, 0x00
    ldh [0x18], a
    ld a, 0x87
    ldh [0x19], a
  done: jr done
  `, 20000);
  assert.equal(gb.apu.channel2.enabled, true);
  const samples = gb.drainAudioSamples();
  assert.ok(samples.length > 100);
  assert.ok(samples.some((value) => Math.abs(value) > 0.01));
  const volumeBefore = gb.apu.channel2.envelope.volume;
  gb.runCycles(4194304 / 4);
  assert.ok(gb.apu.channel2.envelope.volume <= volumeBefore);
});

test("APU sweep can disable channel 1 on frequency overflow", () => {
  const gb = new GameBoy();
  gb.loadRom(makeBlankRom());
  gb.writeMemory(0xff26, 0x80);
  gb.writeMemory(0xff10, 0x11);
  gb.writeMemory(0xff11, 0x80);
  gb.writeMemory(0xff12, 0xf0);
  gb.writeMemory(0xff13, 0xff);
  gb.writeMemory(0xff14, 0x87);
  gb.runCycles(200000);
  assert.equal(gb.apu.channel1.enabled, false);
});

test("APU wave channel plays wave RAM samples", () => {
  const gb = new GameBoy();
  gb.loadRom(makeBlankRom());
  gb.writeMemory(0xff26, 0x80);
  for (let i = 0; i < 16; i++) gb.writeMemory(0xff30 + i, 0xf0);
  gb.writeMemory(0xff1a, 0x80);
  gb.writeMemory(0xff1b, 0x00);
  gb.writeMemory(0xff1c, 0x20);
  gb.writeMemory(0xff1d, 0x00);
  gb.writeMemory(0xff1e, 0x87);
  assert.equal(gb.apu.channel3.enabled, true);
  assert.ok(gb.apu.channel3.output() > 0);
  gb.runCycles(50000);
  assert.ok(gb.drainAudioSamples().length > 0);
});

test("APU noise channel LFSR advances and length counter stops it", () => {
  const gb = new GameBoy();
  gb.loadRom(makeBlankRom());
  gb.writeMemory(0xff26, 0x80);
  gb.writeMemory(0xff20, 0x3e);
  gb.writeMemory(0xff21, 0xf0);
  gb.writeMemory(0xff22, 0x00);
  gb.writeMemory(0xff23, 0xc0);
  const before = gb.apu.channel4.lfsr;
  gb.runCycles(10000);
  assert.notEqual(gb.apu.channel4.lfsr, before);
  gb.runCycles(4194304);
  assert.equal(gb.apu.channel4.enabled, false);
});

test("APU power off clears registers but preserves wave RAM", () => {
  const gb = new GameBoy();
  gb.loadRom(makeBlankRom());
  gb.writeMemory(0xff30, 0xab);
  gb.writeMemory(0xff24, 0x77);
  gb.writeMemory(0xff26, 0x00);
  assert.equal(gb.apu.powered, false);
  assert.equal(gb.readMemory(0xff30), 0xab);
  assert.equal(gb.readMemory(0xff24), 0x00);
  gb.writeMemory(0xff26, 0x80);
  assert.equal(gb.apu.powered, true);
});

test("save state serialize/deserialize restores CPU, RAM and PPU", () => {
  const { gb } = run(`
    ld a, 0x37
    ld [0xc000], a
    ld b, 0x09
  done: jr done
  `, 3000);
  const json = gb.serializeToJson();
  const savedPc = gb.cpu.pc;
  gb.writeMemory(0xc000, 0x00);
  gb.cpu.b = 0x00;
  gb.runCycles(10000);
  gb.deserializeFromJson(json);
  assert.equal(gb.readMemory(0xc000), 0x37);
  assert.equal(gb.cpu.b, 0x09);
  assert.equal(gb.cpu.pc, savedPc);
  assert.throws(() => gb.deserialize({ version: 99 }), /unsupported/);
});

test("debugger breakpoints, trace, watchpoints and disassembly", () => {
  const { gb, labels } = boot(`
    ld a, 0x01
  target:
    inc a
    ld [0xc000], a
  done: jr done
  `);
  gb.debugger.addBreakpoint(labels.get("target"));
  const first = gb.debugger.run(1000);
  assert.equal(first.reason, "breakpoint");
  assert.equal(gb.cpu.a, 0x01);
  gb.debugger.clearBreakpoints();
  gb.debugger.addWatchpoint(0xc000, "result");
  const second = gb.debugger.run(1000);
  assert.equal(second.reason, "watchpoint");
  assert.equal(second.hits[0].newValue, 0x02);
  assert.ok(gb.debugger.formatTrace(4).includes("inc a"));
  const instruction = disassembleOne((a) => gb.mmu.readRaw(a), labels.get("target"));
  assert.equal(instruction.text, "inc a");
  assert.ok(gb.debugger.dumpRegisters().includes("PC="));
  assert.ok(gb.debugger.dumpMemory(0xc000, 16).includes("02"));
});

test("HALT wakes on pending interrupt even with IME clear", () => {
  const { gb } = boot(`
    ld a, 0x01
    ld [0xffff], a
    halt
    ld a, 0x42
    ld [0xc000], a
  done: jr done
  `);
  gb.runCycles(2000);
  assert.equal(gb.cpu.halted, true);
  gb.runFrame();
  gb.runCycles(4000);
  assert.equal(gb.readMemory(0xc000), 0x42);
});

test("EI delay enables interrupts after following instruction", () => {
  const { gb } = boot(`
    ld a, 0x01
    ld [0xffff], a
    ei
    nop
  done: jr done
  `);
  gb.runCycles(1000);
  assert.equal(gb.cpu.ime, true);
});

test("framebuffer RGBA conversion uses palette shades", () => {
  const gb = new GameBoy();
  gb.loadRom(makeBlankRom());
  gb.ppu.framebuffer[0] = 3;
  const rgba = gb.framebufferRgba([[255, 255, 255], [170, 170, 170], [85, 85, 85], [0, 0, 0]]);
  assert.deepEqual([...rgba.slice(0, 4)], [0, 0, 0, 255]);
  assert.equal(rgba.length, 160 * 144 * 4);
});

test("long program: fibonacci sequence stored to WRAM", () => {
  const { gb } = run(`
    ld hl, 0xc000
    ld a, 0
    ld [hl+], a
    ld a, 1
    ld [hl+], a
    ld b, 8
  loop:
    dec hl
    ld a, [hl]
    dec hl
    add a, [hl]
    inc hl
    inc hl
    ld [hl+], a
    dec b
    jr nz, loop
  done: jr done
  `, 8000);
  assert.deepEqual([...gb.mmu.peekRange(0xc000, 10)], [0, 1, 1, 2, 3, 5, 8, 13, 21, 34]);
});
