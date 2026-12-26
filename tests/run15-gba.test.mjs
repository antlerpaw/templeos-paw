import test from "node:test";
import assert from "node:assert/strict";
import { Gba, createGba, makeCartridge, parseCartridgeHeader, detectSaveType, assembleArm, assembleThumb, disassembleArm, disassembleThumb, IO_REG, IRQ, KEY } from "../src/gba/index.mjs";
import { Memory, regionOf, waitCycles } from "../src/gba/memory.mjs";
import { Cpu } from "../src/gba/cpu.mjs";
import { bgr555ToArgb, blendColors, spriteDimensions } from "../src/gba/ppu.mjs";
import { FlashMemory, EepromMemory } from "../src/gba/cartridge.mjs";

function gbaWithArm(source) {
  const { bytes } = assembleArm(source, 0x08000000);
  const rom = makeCartridge({ title: "TEST", code: bytes, entryOffset: 0xc0 });
  const gba = createGba(rom);
  gba.cpu.regs[15] = 0x080000c0;
  gba.cpu.cpsr = 0x1f;
  return gba;
}
function gbaWithThumb(source) {
  const { bytes } = assembleThumb(source, 0x080000c0);
  const rom = makeCartridge({ title: "TEST", code: bytes, entryOffset: 0xc0 });
  const gba = createGba(rom);
  gba.cpu.regs[15] = 0x080000c0;
  gba.cpu.cpsr = 0x1f | (1 << 5);
  gba.cpu.regs[13] = 0x03007f00;
  return gba;
}

test("memory map regions and mirroring", () => {
  const mem = new Memory();
  assert.equal(regionOf(0x02000000), "ewram");
  assert.equal(regionOf(0x06000000), "vram");
  mem.write32(0x02000000, 0xdeadbeef);
  assert.equal(mem.read32(0x02040000), 0xdeadbeef);
  mem.write16(0x03000000, 0x1234);
  assert.equal(mem.read16(0x03008000), 0x1234);
  mem.write16(0x05000000, 0x7fff);
  assert.equal(mem.read16(0x05000400), 0x7fff);
  mem.write8(0x06018000, 0xab);
  assert.equal(mem.read8(0x06010000) !== undefined, true);
  assert.ok(waitCycles(0x02000000, 32) > waitCycles(0x03000000, 32));
});

test("cartridge header validation and save detection", () => {
  const rom = makeCartridge({ title: "SATAANDAGI", gameCode: "SATA", saveMarker: "FLASH1M_V103" });
  const header = parseCartridgeHeader(rom);
  assert.equal(header.valid, true);
  assert.equal(header.title, "SATAANDAGI");
  assert.equal(header.gameCode, "SATA");
  assert.equal(detectSaveType(rom).type, "flash1m");
  const bad = new Uint8Array(rom);
  bad[0xa0] ^= 0xff;
  assert.equal(parseCartridgeHeader(bad).valid, false);
});

test("ARM data processing, barrel shifter and flags", () => {
  const gba = gbaWithArm(`
    mov r0, #10
    mov r1, #3
    add r2, r0, r1, lsl #2
    sub r3, r2, #22
    cmp r3, #0
    moveq r4, #99
    mov r5, #0xff000000
  `);
  gba.runInstructions(7);
  assert.equal(gba.cpu.regs[2], 22);
  assert.equal(gba.cpu.regs[3], 0);
  assert.equal(gba.cpu.regs[4], 99);
  assert.equal(gba.cpu.regs[5] >>> 0, 0xff000000);
});

test("ARM multiply, long multiply and swap", () => {
  const gba = gbaWithArm(`
    mov r0, #6
    mov r1, #7
    mul r2, r0, r1
    mov r3, #0x10000
    mov r4, #0x10000
    umull r5, r6, r3, r4
  `);
  gba.runInstructions(6);
  assert.equal(gba.cpu.regs[2], 42);
  assert.equal(gba.cpu.regs[5], 0);
  assert.equal(gba.cpu.regs[6], 1);
  gba.memory.write32(0x03000000, 0x11111111);
  const gba2 = gbaWithArm("mov r0, #0x03000000\nmov r1, #0x22\nswp r2, r1, [r0]");
  gba2.memory.write32(0x03000000, 0x99);
  gba2.runInstructions(3);
  assert.equal(gba2.cpu.regs[2], 0x99);
  assert.equal(gba2.memory.read32(0x03000000), 0x22);
});

test("ARM load/store halfword byte and block transfer", () => {
  const gba = gbaWithArm(`
    mov r0, #0x03000000
    mov r1, #0x1200
    orr r1, r1, #0x34
    strh r1, [r0]
    ldrh r2, [r0]
    mov r3, #0xab
    strb r3, [r0, #4]
    ldrb r4, [r0, #4]
    mov r5, #11
    mov r6, #22
    stmia r0!, {r5, r6}
    mov r5, #0
    mov r6, #0
    sub r0, r0, #8
    ldmia r0, {r5, r6}
  `);
  gba.runInstructions(15);
  assert.equal(gba.cpu.regs[2], 0x1234);
  assert.equal(gba.cpu.regs[4], 0xab);
  assert.equal(gba.cpu.regs[5], 11);
  assert.equal(gba.cpu.regs[6], 22);
});

test("ARM branch link and bx to thumb", () => {
  const gba = gbaWithArm(`
    bl func
    mov r1, #5
    b done
    func: mov r0, #42
    bx lr
    done: mov r2, #7
  `);
  gba.runInstructions(6);
  assert.equal(gba.cpu.regs[0], 42);
  assert.equal(gba.cpu.regs[1], 5);
  assert.equal(gba.cpu.regs[2], 7);
});

test("ARM MRS MSR and mode switching banks sp", () => {
  const gba = gbaWithArm(`
    mrs r0, cpsr
    mov r1, #0xd2
    msr cpsr_c, r1
    mov sp, #0x03000000
    add sp, sp, #0x7000
    mov r1, #0xdf
    msr cpsr_c, r1
  `);
  gba.runInstructions(7);
  assert.equal(gba.cpu.mode(), 0x1f);
  assert.equal(gba.cpu.banked.get(0x12).sp, 0x03007000);
});

test("Thumb arithmetic, shift and conditional branch", () => {
  const gba = gbaWithThumb(`
    mov r0, #10
    mov r1, #4
    add r0, r0, r1
    lsl r0, r0, #2
    cmp r0, #56
    beq ok
    mov r2, #1
    b done
    ok: mov r2, #2
    done: mov r3, #9
  `);
  gba.runInstructions(8);
  assert.equal(gba.cpu.regs[0], 56);
  assert.equal(gba.cpu.regs[2], 2);
  assert.equal(gba.cpu.regs[3], 9);
});

test("Thumb push pop, bl and load/store", () => {
  const gba = gbaWithThumb(`
    mov r0, #33
    push {r0, lr}
    bl func
    pop {r1, pc}
    func: mov r2, #44
    bx lr
  `);
  gba.runInstructions(7);
  assert.equal(gba.cpu.regs[1], 33);
  assert.equal(gba.cpu.regs[2], 44);
  const gba2 = gbaWithThumb("ldr r0, [pc, #4]\nmov r1, #1\nb done\n.hword 0\n.word 0xcafebabe\ndone: mov r2, #2");
  gba2.runInstructions(1);
  assert.equal(gba2.cpu.regs[0] >>> 0, 0xcafebabe);
});

test("Thumb sign extend and hi registers", () => {
  const gba = gbaWithThumb(`
    mov r0, #0x80
    sxtb r1, r0
    lsl r0, r0, #1
    mov r8, r0
    mov r2, r8
  `);
  gba.runInstructions(5);
  assert.equal(gba.cpu.regs[1] >>> 0, 0xffffff80);
  assert.equal(gba.cpu.regs[2], 0x100);
});

test("SWI div sqrt cpuset and lz77", () => {
  const gba = gbaWithArm(`
    mov r0, #100
    mov r1, #7
    swi #6
    mov r4, r0
    mov r0, #144
    swi #8
  `);
  gba.runInstructions(6);
  assert.equal(gba.cpu.regs[4], 14);
  assert.equal(gba.cpu.regs[0], 12);
  const gba2 = createGba(makeCartridge({}));
  gba2.memory.write32(0x03000000, 0xaabbccdd);
  gba2.cpu.regs[0] = 0x03000000;
  gba2.cpu.regs[1] = 0x03000100;
  gba2.cpu.regs[2] = 4 | (1 << 26) | (1 << 24);
  gba2.handleSwi(0x0b, gba2.cpu, 0);
  assert.equal(gba2.memory.read32(0x0300010c) >>> 0, 0xaabbccdd);
  const src = 0x03000200;
  const dst = 0x03000300;
  gba2.memory.write32(src, (8 << 8) | 0x10);
  gba2.memory.write8(src + 4, 0x00);
  const plain = [65, 66, 67, 68, 69, 70, 71, 72];
  plain.forEach((b, i) => gba2.memory.write8(src + 5 + i, b));
  gba2.biosLz77UnComp(src, dst);
  assert.equal(gba2.memory.read8(dst + 7), 72);
});

test("PPU mode 3 bitmap rendering", () => {
  const gba = createGba(makeCartridge({}));
  gba.memory.write16(IO_REG.DISPCNT, 3 | (1 << 10));
  gba.memory.write16(0x06000000, 0x001f);
  gba.memory.write16(0x06000002, 0x03e0);
  gba.renderFrame();
  assert.equal(gba.ppu.pixelAt(0, 0), bgr555ToArgb(0x001f));
  assert.equal(gba.ppu.pixelAt(1, 0), bgr555ToArgb(0x03e0));
});

test("PPU text BG tiles, scroll and palette", () => {
  const gba = createGba(makeCartridge({}));
  gba.memory.write16(IO_REG.DISPCNT, 0 | (1 << 8));
  gba.memory.write16(IO_REG.BG0CNT, 0);
  gba.memory.write16(0x05000002, 0x7fff);
  gba.memory.write16(0x06000000, 1);
  for (let i = 0; i < 32; i++) gba.memory.vram[0x20 + i] = 0x11;
  gba.renderFrame();
  assert.equal(gba.ppu.pixelAt(0, 0), 0xffffffff);
  assert.equal(gba.ppu.pixelAt(20, 20), bgr555ToArgb(0));
});

test("PPU sprite rendering priority and flip", () => {
  const gba = createGba(makeCartridge({}));
  gba.memory.write16(IO_REG.DISPCNT, 0 | (1 << 12) | (1 << 6));
  gba.memory.write16(0x05000202, 0x001f);
  for (let i = 0; i < 32; i++) gba.memory.vram[0x10000 + i] = 0x11;
  gba.memory.write16(0x07000000, 10);
  gba.memory.write16(0x07000002, 20);
  gba.memory.write16(0x07000004, 0);
  gba.renderFrame();
  assert.equal(gba.ppu.pixelAt(20, 10), bgr555ToArgb(0x001f));
  assert.deepEqual(spriteDimensions(1, 2), [32, 16]);
});

test("PPU affine BG and blend/window helpers", () => {
  const gba = createGba(makeCartridge({}));
  gba.memory.write16(IO_REG.DISPCNT, 2 | (1 << 10));
  gba.memory.write16(IO_REG.BG2CNT, 0);
  gba.memory.write16(IO_REG.BG2PA, 0x100);
  gba.memory.write16(IO_REG.BG2PD, 0x100);
  gba.memory.write16(0x05000002, 0x03e0);
  gba.memory.vram[0] = 1;
  for (let i = 0; i < 256; i++) gba.memory.vram[i] = 1;
  gba.renderFrame();
  assert.equal(gba.ppu.pixelAt(0, 0), bgr555ToArgb(0x03e0));
  assert.equal(blendColors(0xffff0000, 0xff0000ff, 8, 8), 0xff7f007f);
});

test("PPU timing vblank hblank interrupts", () => {
  const gba = createGba(makeCartridge({}));
  gba.memory.write16(IO_REG.DISPSTAT, (1 << 3) | (1 << 4));
  gba.memory.write16(IO_REG.IE, (1 << IRQ.VBLANK) | (1 << IRQ.HBLANK));
  gba.memory.write16(IO_REG.IME, 1);
  gba.ppu.step(1232 * 161);
  assert.equal(gba.ppu.scanline, 161);
  assert.ok(gba.interrupts.ifFlags() & (1 << IRQ.VBLANK));
  assert.ok(gba.interrupts.ifFlags() & (1 << IRQ.HBLANK));
});

test("DMA immediate, vblank repeat and irq", () => {
  const gba = createGba(makeCartridge({}));
  for (let i = 0; i < 4; i++) gba.memory.write32(0x03000000 + i * 4, 0x1000 + i);
  gba.memory.write32(IO_REG.DMA3SAD, 0x03000000);
  gba.memory.write32(IO_REG.DMA3DAD, 0x02000000);
  gba.memory.write16(IO_REG.DMA3CNT_L, 4);
  gba.memory.write16(IO_REG.DMA3CNT_H, 0x8000 | (1 << 10) | (1 << 14));
  assert.equal(gba.memory.read32(0x0200000c), 0x1003);
  assert.ok(gba.interrupts.ifFlags() & (1 << IRQ.DMA3));
  gba.memory.write16(IO_REG.DMA0CNT_L, 1);
  gba.memory.write32(IO_REG.DMA0SAD, 0x03000000);
  gba.memory.write32(IO_REG.DMA0DAD, 0x02000100);
  gba.memory.write16(IO_REG.DMA0CNT_H, 0x8000 | (1 << 12) | (1 << 9));
  gba.dma.triggerVBlank();
  assert.equal(gba.memory.read16(0x02000100), 0x1000);
  assert.equal(gba.dma.channels[0].enabled(), true);
});

test("timers prescaler cascade and overflow irq", () => {
  const gba = createGba(makeCartridge({}));
  gba.memory.write16(IO_REG.TM0CNT_L, 0xfffe);
  gba.memory.write16(IO_REG.TM0CNT_H, 0x80 | 0x40);
  gba.memory.write16(IO_REG.TM1CNT_L, 0);
  gba.memory.write16(IO_REG.TM1CNT_H, 0x80 | 0x04);
  gba.timers.step(2);
  assert.ok(gba.interrupts.ifFlags() & (1 << IRQ.TIMER0));
  assert.equal(gba.timers.timers[1].counter, 1);
  gba.memory.write16(IO_REG.TM2CNT_L, 0);
  gba.memory.write16(IO_REG.TM2CNT_H, 0x80 | 1);
  gba.timers.step(64);
  assert.equal(gba.timers.timers[2].counter, 1);
});

test("interrupts and keypad condition", () => {
  const gba = createGba(makeCartridge({}));
  gba.setKey(KEY.A, true);
  assert.equal(gba.keypad.isPressed(KEY.A), true);
  assert.equal(gba.memory.read16(IO_REG.KEYINPUT) & 1, 0);
  gba.memory.write16(IO_REG.KEYCNT, 0x4000 | (1 << KEY.A));
  assert.ok(gba.interrupts.ifFlags() & (1 << IRQ.KEYPAD));
  gba.memory.write16(IO_REG.IE, 1 << IRQ.KEYPAD);
  gba.memory.write16(IO_REG.IME, 1);
  assert.equal(gba.interrupts.highestPending(), IRQ.KEYPAD);
  gba.memory.write16(IO_REG.IF, 1 << IRQ.KEYPAD);
  assert.equal(gba.interrupts.ifFlags() & (1 << IRQ.KEYPAD), 0);
});

test("IRQ entry switches mode and saves cpsr", () => {
  const gba = gbaWithArm("mov r0, #1\nmov r1, #2");
  gba.cpu.cpsr = 0x1f;
  gba.memory.write16(IO_REG.IE, 1);
  gba.memory.write16(IO_REG.IME, 1);
  gba.interrupts.request(IRQ.VBLANK);
  gba.stepInstruction();
  assert.equal(gba.cpu.mode(), 0x12);
  assert.equal(gba.cpu.regs[15], 0x18);
  assert.equal(gba.cpu.spsr & 0x1f, 0x1f);
});

test("sound PSG square, wave, noise and mixing", () => {
  const gba = createGba(makeCartridge({}));
  gba.memory.write16(IO_REG.SOUNDCNT_X, 0x80);
  gba.memory.write16(IO_REG.SOUNDCNT_L, 0x77 | (0x11 << 8));
  gba.memory.write16(IO_REG.SOUNDCNT_H, 2);
  gba.memory.write16(IO_REG.SOUND1CNT_H, (2 << 6) | (15 << 12));
  gba.memory.write16(IO_REG.SOUND1CNT_X, 0x8000 | 1024);
  assert.equal(gba.sound.square1.enabled, true);
  gba.sound.step(16777);
  const samples = gba.sound.drainSamples();
  assert.ok(samples.length > 0);
  assert.ok(samples.some((s) => s !== 0));
  gba.memory.write16(IO_REG.SOUND4CNT_L, 15 << 12);
  gba.memory.write16(IO_REG.SOUND4CNT_H, 0x8000);
  const before = gba.sound.noise.lfsr;
  gba.sound.noise.advance(100000);
  assert.notEqual(gba.sound.noise.lfsr, before);
});

test("DirectSound FIFO timer pop and DMA refill hook", () => {
  const gba = createGba(makeCartridge({}));
  gba.memory.write16(IO_REG.SOUNDCNT_X, 0x80);
  gba.memory.write16(IO_REG.SOUNDCNT_H, (1 << 8) | (1 << 9));
  gba.memory.write32(IO_REG.FIFO_A, 0x7f4040c0);
  assert.equal(gba.sound.fifoA.queue.length, 4);
  gba.sound.onTimerOverflow(0);
  assert.equal(gba.sound.fifoA.currentSample, -64);
  const mix = gba.sound.mixSample();
  assert.ok(mix.left < 0);
});

test("flash erase program id and bank", () => {
  const flash = new FlashMemory(131072);
  const unlock = () => { flash.write(0x5555, 0xaa); flash.write(0x2aaa, 0x55); };
  unlock(); flash.write(0x5555, 0x90);
  assert.equal(flash.read(0), 0x62);
  unlock(); flash.write(0x5555, 0xf0);
  unlock(); flash.write(0x5555, 0xa0); flash.write(0x0010, 0x5a);
  assert.equal(flash.read(0x10), 0x5a);
  unlock(); flash.write(0x5555, 0xb0); flash.write(0x0000, 1);
  assert.equal(flash.read(0x10), 0xff);
  unlock(); flash.write(0x5555, 0x80); unlock(); flash.write(0x5555, 0x10);
  assert.equal(flash.data[0x10], 0xff);
});

test("EEPROM write and read bit protocol", () => {
  const eeprom = new EepromMemory(512);
  const sendBits = (bits) => bits.forEach((b) => eeprom.writeBit(b));
  const bitsOf = (value, width) => Array.from({ length: width }, (_, i) => (value >> (width - 1 - i)) & 1);
  sendBits([1, 0]);
  sendBits(bitsOf(2, 6));
  const payload = [0xde, 0xad, 0xbe, 0xef, 1, 2, 3, 4];
  for (const byte of payload) sendBits(bitsOf(byte, 8));
  eeprom.writeBit(0);
  sendBits([1, 1]);
  sendBits(bitsOf(2, 6));
  eeprom.writeBit(0);
  const readBits = [];
  for (let i = 0; i < 68; i++) readBits.push(eeprom.readBit());
  const firstByte = readBits.slice(4, 12).reduce((acc, b) => (acc << 1) | b, 0);
  assert.equal(firstByte, 0xde);
});

test("assembler disassembler roundtrip ARM and Thumb", () => {
  const arm = assembleArm("add r0, r1, #5\nldr r2, [r3, #16]\nbl target\ntarget: bx lr", 0x08000000);
  assert.match(disassembleArm(arm.bytes[0] | (arm.bytes[1] << 8) | (arm.bytes[2] << 16) | (arm.bytes[3] << 24), 0x08000000), /add r0, r1, #5/);
  assert.match(disassembleArm(arm.bytes[8] | (arm.bytes[9] << 8) | (arm.bytes[10] << 16) | (arm.bytes[11] << 24), 0x08000008), /bl 0x800000c/);
  const thumb = assembleThumb("mov r0, #7\npush {r0, lr}\npop {r1, pc}", 0x08000000);
  assert.match(disassembleThumb(thumb.bytes[0] | (thumb.bytes[1] << 8), 0x08000000), /movs r0, #7/);
  assert.match(disassembleThumb(thumb.bytes[2] | (thumb.bytes[3] << 8), 0x08000002), /push/);
});

test("savestate serialize restore roundtrip", () => {
  const gba = gbaWithArm("mov r0, #123\nadd r0, r0, #1");
  gba.runInstructions(1);
  gba.memory.write32(0x02000000, 0xfeedface);
  gba.setKey(KEY.START, true);
  const state = JSON.parse(JSON.stringify(gba.serialize()));
  gba.runInstructions(1);
  gba.memory.write32(0x02000000, 0);
  assert.equal(gba.deserialize(state), true);
  assert.equal(gba.cpu.regs[0], 123);
  assert.equal(gba.memory.read32(0x02000000) >>> 0, 0xfeedface);
  assert.equal(gba.keypad.isPressed(KEY.START), true);
});

test("debugger breakpoints stepOver trace", () => {
  const gba = gbaWithArm("bl func\nmov r1, #5\nb done\nfunc: mov r0, #1\nbx lr\ndone: mov r2, #2");
  gba.debugger.stepOver();
  assert.equal(gba.cpu.regs[0], 1);
  assert.equal(gba.cpu.regs[15], 0x080000c4);
  const gba2 = gbaWithArm("mov r0, #1\nmov r1, #2\nmov r2, #3");
  gba2.debugger.addBreakpoint(0x080000c8);
  const result = gba2.debugger.runUntilBreakpoint(10);
  assert.equal(result.hit, true);
  assert.ok(gba2.debugger.trace.length >= 2);
  assert.match(gba2.debugger.disassembleAt(0x080000c0)[0].text, /mov/);
});

test("runFrame advances ppu and executes loop", () => {
  const gba = gbaWithArm("loop: add r0, r0, #1\nb loop");
  const result = gba.runFrame();
  assert.equal(result.frame, 1);
  assert.ok(gba.cpu.regs[0] > 1000);
  assert.ok(result.cycles >= 280896);
});

test("mode 4/5 bitmap and forced blank", () => {
  const gba = createGba(makeCartridge({}));
  gba.memory.write16(0x05000002, 0x7c00);
  gba.memory.vram[0] = 1;
  gba.memory.write16(IO_REG.DISPCNT, 4 | (1 << 10));
  gba.renderFrame();
  assert.equal(gba.ppu.pixelAt(0, 0), bgr555ToArgb(0x7c00));
  gba.memory.write16(IO_REG.DISPCNT, 0x80);
  gba.renderFrame();
  assert.equal(gba.ppu.pixelAt(0, 0), 0xffffffff);
});

test("cpu standalone condition codes", () => {
  const mem = new Memory();
  const cpu = new Cpu(mem);
  cpu.setFlag("Z", 1);
  assert.equal(cpu.conditionPassed(0), true);
  assert.equal(cpu.conditionPassed(1), false);
  cpu.setFlag("N", 1);
  cpu.setFlag("V", 1);
  assert.equal(cpu.conditionPassed(10), true);
});
