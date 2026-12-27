import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createSystem, createDebugger, assemble, disassemble,
  MemoryBus, CartridgeHeader, buildCartridgeHeader,
  detectRomByteOrder, normalizeRom, cicChecksum,
  Texture, Rdp, blendPixels, combineColors, decodeTexel,
  BLEND_ALPHA, BLEND_ADD, TEX_FMT_IA, TEX_SIZE_8,
  TEX_FMT_CI, TEX_SIZE_4, Vertex, Fpu, Cop0,
  broadcastElement, crc32, packRGBA, unpackRGBA,
  rgba5551ToRGBA, rgbaTo5551, BUTTON_A, BUTTON_START,
  MI_INTR_VI, MI_INTR_PI, EXC_SYS, EXC_OV, EXC_TLBL,
} from "../src/n64/index.mjs";

function runSrc(src, steps = 500, options = {}) {
  const system = createSystem({ rdramSize: 1024 * 1024, ...options });
  const assembled = assemble(src, 0x80000400);
  system.loadProgram(assembled.bytes, 0x80000400);
  system.runSteps(steps);
  return { system, assembled };
}

test("cpu arithmetic and loop with delay slot", () => {
  const { system } = runSrc(`
    li t0, 0
    li t1, 10
  loop:
    add t0, t0, t1
    addi t1, t1, -1
    bne t1, zero, loop
    nop
    move v0, t0
  done: j done
    nop
  `);
  assert.equal(system.cpu.getReg(2), 55n);
});

test("cpu 64-bit registers and shifts", () => {
  const { system } = runSrc(`
    li t0, 1
    dsll t1, t0, 40
    dsrl t2, t1, 40
    daddiu t3, t1, 5
    dsra t4, t3, 40
  done: j done
    nop
  `);
  assert.equal(system.cpu.getReg(9), 1n << 40n);
  assert.equal(system.cpu.getReg(10), 1n);
  assert.equal(system.cpu.getReg(12), 1n);
});

test("cpu mult div hi lo", () => {
  const { system } = runSrc(`
    li t0, 17
    li t1, 5
    mult t0, t1
    mflo t2
    div t0, t1
    mflo t3
    mfhi t4
    multu t0, t1
    mfhi t5
  done: j done
    nop
  `);
  assert.equal(system.cpu.getReg(10), 85n);
  assert.equal(system.cpu.getReg(11), 3n);
  assert.equal(system.cpu.getReg(12), 2n);
  assert.equal(system.cpu.getReg(13), 0n);
});

test("cpu memory load store sizes and sign extension", () => {
  const { system } = runSrc(`
    lui t3, 0x8000
    li t0, -5
    sb t0, 0(t3)
    lb t1, 0(t3)
    lbu t2, 0(t3)
    sh t0, 2(t3)
    lh t4, 2(t3)
    lhu t5, 2(t3)
    sw t0, 4(t3)
    lw t6, 4(t3)
    lwu t7, 4(t3)
    sd t0, 8(t3)
    ld s0, 8(t3)
  done: j done
    nop
  `);
  assert.equal(system.cpu.getReg(9), (1n << 64n) - 5n);
  assert.equal(system.cpu.getReg(10), 251n);
  assert.equal(system.cpu.getReg(12), (1n << 64n) - 5n);
  assert.equal(system.cpu.getReg(13), 65531n);
  assert.equal(system.cpu.getReg(15), 0xfffffffbn);
  assert.equal(system.cpu.getReg(16), (1n << 64n) - 5n);
});

test("cpu unaligned lwl lwr swl swr", () => {
  const { system } = runSrc(`
    lui t3, 0x8000
    li t0, 0x11223344
    sw t0, 0(t3)
    li t1, 0
    lwl t1, 1(t3)
    lwr t1, 4(t3)
  done: j done
    nop
  `);
  assert.equal(system.cpu.getReg32(9), 0x22334400);
});

test("cpu jal jr and stack", () => {
  const { system } = runSrc(`
    li sp, 0x80080000
    jal func
    nop
    move v0, t0
  done: j done
    nop
  func:
    li t0, 99
    jr ra
    nop
  `);
  assert.equal(system.cpu.getReg(2), 99n);
});

test("cpu branch likely skips delay slot", () => {
  const { system } = runSrc(`
    li t0, 1
    li t1, 2
    beql t0, t1, skip
    li t2, 111
    li t2, 222
  skip:
    move v0, t2
  done: j done
    nop
  `);
  assert.equal(system.cpu.getReg(2), 222n);
});

test("cpu overflow exception vector", () => {
  const system = createSystem({ rdramSize: 1024 * 1024 });
  const handler = assemble(`
    mfc0 k0, $13
    eret
    nop
  `, 0x80000180);
  system.bus.writeBytes(0x180, handler.bytes);
  const prog = assemble(`
    li t0, 0x7fffffff
    addi t1, t0, 1
    li v0, 1
  done: j done
    nop
  `, 0x80000400);
  system.loadProgram(prog.bytes, 0x80000400);
  system.cpu.cop0.setStatus(0x34000001);
  system.runSteps(30);
  assert.equal(system.cpu.lastException.code, EXC_OV);
});

test("cpu syscall exception cause", () => {
  const { system } = runSrc(`
    syscall
    nop
  done: j done
    nop
  `, 1);
  assert.equal(system.cpu.lastException.code, EXC_SYS);
  assert.equal(system.cpu.pc, 0x80000180);
});

test("cop0 tlb translation and miss", () => {
  const bus = new MemoryBus({ rdramSize: 1024 * 1024 });
  const cop0 = new Cop0();
  cop0.write(5, 0n);
  cop0.write(10, BigInt(0x00400000));
  cop0.write(2, BigInt((0x10 << 6) | 0x06));
  cop0.write(3, BigInt((0x11 << 6) | 0x06));
  cop0.write(0, 0n);
  cop0.tlbWriteIndexed();
  assert.equal(cop0.translate(0x00400123, false), 0x00010123);
  assert.throws(
    () => cop0.translate(0x00800000, false),
    (err) => err.code === EXC_TLBL,
  );
  void bus;
});

test("cop0 count compare interrupt", () => {
  const cop0 = new Cop0();
  cop0.write(11, 5n);
  cop0.tickCount(10);
  assert.notEqual(cop0.cause() & (1 << 15), 0);
});

test("fpu single arithmetic via assembler", () => {
  const { system } = runSrc(`
    li t0, 0x40000000
    mtc1 t0, $f0
    li t0, 0x40400000
    mtc1 t0, $f2
    add.s $f4, $f0, $f2
    mul.s $f6, $f0, $f2
    cvt.w.s $f8, $f4
    mfc1 t1, $f8
  done: j done
    nop
  `);
  assert.equal(system.cpu.fpu.getSingle(4), 5);
  assert.equal(system.cpu.fpu.getSingle(6), 6);
  assert.equal(system.cpu.getReg(9), 5n);
});

test("fpu double compare and bc1t", () => {
  const { system } = runSrc(`
    li t0, 3
    mtc1 t0, $f0
    cvt.d.w $f2, $f0
    li t0, 4
    mtc1 t0, $f4
    cvt.d.w $f6, $f4
    c.lt.d $f2, $f6
    bc1t less
    nop
    li v0, 0
    j done
    nop
  less:
    li v0, 1
  done: j done
    nop
  `);
  assert.equal(system.cpu.getReg(2), 1n);
  assert.equal(system.cpu.fpu.getDouble(2), 3);
});

test("fpu direct ops and rounding", () => {
  const fpu = new Fpu();
  fpu.setSingle(0, 2.5);
  fpu.setSingle(2, 0.5);
  fpu.divS(4, 0, 2);
  assert.equal(fpu.getSingle(4), 5);
  fpu.sqrtS(6, 4);
  assert.ok(Math.abs(fpu.getSingle(6) - Math.sqrt(5)) < 1e-6);
  fpu.setDouble(8, -2.7);
  fpu.truncWD(10, 8);
  assert.equal(fpu.getWord(10) | 0, -2);
  fpu.ceilWD(12, 8);
  assert.equal(fpu.getWord(12) | 0, -2);
  fpu.floorWD(14, 8);
  assert.equal(fpu.getWord(14) | 0, -3);
});

test("memory bus regions and mmio", () => {
  const system = createSystem({ rdramSize: 1024 * 1024 });
  system.bus.write32(0x100, 0xdeadbeef);
  assert.equal(system.bus.read32(0x100), 0xdeadbeef);
  system.bus.write32(0x04000000, 0x12345678);
  assert.equal(system.bus.read32(0x04000000), 0x12345678);
  assert.equal(system.bus.regionOf(0x04001000), "imem");
  assert.equal(system.bus.regionOf(0x04400000), "mmio");
  system.bus.write32(0x04400008, 640);
  assert.equal(system.bus.read32(0x04400008), 640);
});

test("cartridge header parse and build", () => {
  const headerBytes = buildCartridgeHeader({
    name: "TEMPLE PAW", bootAddress: 0x80000400, countryCode: "E",
  });
  const rom = new Uint8Array(0x2000);
  rom.set(headerBytes);
  const header = new CartridgeHeader(rom);
  assert.equal(header.name, "TEMPLE PAW");
  assert.equal(header.bootAddress, 0x80000400);
  assert.equal(header.regionName(), "North America");
  assert.equal(detectRomByteOrder(rom), "z64");
});

test("rom byte order normalization v64", () => {
  const z64 = new Uint8Array([0x80, 0x37, 0x12, 0x40, 1, 2, 3, 4]);
  const v64 = new Uint8Array([0x37, 0x80, 0x40, 0x12, 2, 1, 4, 3]);
  assert.equal(detectRomByteOrder(v64), "v64");
  assert.deepEqual(normalizeRom(v64), z64);
});

test("cic checksum deterministic", () => {
  const rom = new Uint8Array(0x2000);
  for (let i = 0; i < rom.length; i += 1) {
    rom[i] = i & 0xff;
  }
  const a = cicChecksum(rom);
  const b = cicChecksum(rom);
  assert.deepEqual(a, b);
  assert.notEqual(a.crc1, 0);
});

test("pi dma rom to rdram via mmio", () => {
  const system = createSystem({ rdramSize: 1024 * 1024 });
  const rom = new Uint8Array(0x2000);
  rom.set(buildCartridgeHeader({ name: "DMA TEST" }));
  for (let i = 0; i < 64; i += 1) {
    rom[0x1000 + i] = i;
  }
  system.loadRom(rom);
  system.bus.write32(0x04600000, 0x2000);
  system.bus.write32(0x04600004, 0x10001000);
  system.bus.write32(0x04600008, 63);
  assert.equal(system.bus.read8(0x2000), 0);
  assert.equal(system.bus.read8(0x203f), 63);
  assert.notEqual(system.miIntr & MI_INTR_PI, 0);
});

test("sp dma to dmem and imem", () => {
  const system = createSystem({ rdramSize: 1024 * 1024 });
  system.bus.write32(0x3000, 0xaabbccdd);
  system.bus.spDmaToRsp(0x0000, 0x3000, 8);
  assert.equal(system.bus.read32(0x04000000), 0xaabbccdd);
  system.bus.spDmaToRsp(0x1000, 0x3000, 8);
  assert.equal(system.bus.read32(0x04001000), 0xaabbccdd);
  system.bus.spDmaFromRsp(0x4000, 0x0000, 8);
  assert.equal(system.bus.read32(0x4000), 0xaabbccdd);
});

test("rsp scalar program in imem", () => {
  const system = createSystem({ rdramSize: 1024 * 1024 });
  const prog = assemble(`
    li t0, 20
    li t1, 22
    add t2, t0, t1
    break
    nop
  `, 0);
  system.bus.imem.set(prog.bytes);
  system.rsp.start(0);
  system.rsp.run(20);
  assert.equal(system.rsp.regs[10], 42);
  assert.equal(system.rsp.halted, true);
});

test("rsp vector add multiply logic compare", () => {
  const system = createSystem({ rdramSize: 1024 * 1024 });
  const rsp = system.rsp;
  rsp.setVector(1, [1, 2, 3, 4, 5, 6, 7, 8]);
  rsp.setVector(2, [10, 20, 30, 40, 50, 60, 70, 80]);
  rsp.executeVectorOp(0x10, 3, 1, 2, 0);
  assert.deepEqual(rsp.getVector(3), [11, 22, 33, 44, 55, 66, 77, 88]);
  rsp.executeVectorOp(0x28, 4, 1, 2, 0);
  assert.equal(rsp.getVector(4)[0], 0);
  rsp.executeVectorOp(0x20, 5, 1, 2, 0);
  assert.deepEqual(rsp.getVector(5), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.equal(rsp.vcc & 0xff, 0xff);
  rsp.setVector(6, [16384, 16384, 0, 0, 0, 0, 0, 0]);
  rsp.setVector(7, [16384, 8192, 0, 0, 0, 0, 0, 0]);
  rsp.executeVectorOp(0x00, 8, 6, 7, 0);
  assert.equal(rsp.getVector(8)[0], 8192);
  assert.equal(rsp.getVector(8)[1], 4096);
});

test("rsp broadcast element select", () => {
  const vector = new Int16Array([1, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual(Array.from(broadcastElement(vector, 8)), [1, 1, 1, 1, 1, 1, 1, 1]);
  assert.deepEqual(Array.from(broadcastElement(vector, 2)), [1, 2, 3, 4, 1, 2, 3, 4]);
  assert.deepEqual(Array.from(broadcastElement(vector, 4)), [1, 2, 1, 2, 1, 2, 1, 2]);
});

test("rsp vector load store quad", () => {
  const system = createSystem({ rdramSize: 1024 * 1024 });
  const rsp = system.rsp;
  for (let i = 0; i < 8; i += 1) {
    rsp.dmemWrite16(i * 2, 100 + i);
  }
  rsp.regs[8] = 0;
  const loadInstr = (0x32 << 26) | (8 << 21) | (3 << 16) | (0x04 << 11);
  rsp.execute(loadInstr, 0);
  assert.deepEqual(rsp.getVector(3), [100, 101, 102, 103, 104, 105, 106, 107]);
  rsp.regs[8] = 0x100;
  const storeInstr = (0x3a << 26) | (8 << 21) | (3 << 16) | (0x04 << 11);
  rsp.execute(storeInstr, 0);
  assert.equal(rsp.dmemRead16(0x100), 100);
  assert.equal(rsp.dmemRead16(0x10e), 107);
});

test("rdp triangle rasterization and zbuffer", () => {
  const rdp = new Rdp(64, 64);
  rdp.clear(0x000000ff);
  const drawn = rdp.rasterizeTriangle(
    new Vertex(0, 0, 0.5, 0, 0, 0xff0000ff),
    new Vertex(64, 0, 0.5, 1, 0, 0xff0000ff),
    new Vertex(0, 64, 0.5, 0, 1, 0xff0000ff),
    { textured: false },
  );
  assert.ok(drawn > 1000);
  assert.equal(rdp.getPixel(2, 2), 0xff0000ff);
  rdp.rasterizeTriangle(
    new Vertex(0, 0, 0.9, 0, 0, 0x00ff00ff),
    new Vertex(64, 0, 0.9, 1, 0, 0x00ff00ff),
    new Vertex(0, 64, 0.9, 0, 1, 0x00ff00ff),
    { textured: false },
  );
  assert.equal(rdp.getPixel(2, 2), 0xff0000ff);
});

test("rdp textured triangle checkerboard", () => {
  const rdp = new Rdp(64, 64);
  rdp.clear(0x000000ff);
  rdp.texture = Texture.checkerboard(8, 8, 4, 0xff0000ff, 0x0000ffff);
  rdp.textureRect(0, 0, 64, 64, 0, 0, 1, 1);
  assert.equal(rdp.getPixel(4, 4), 0xff0000ff);
  assert.equal(rdp.getPixel(40, 4), 0x0000ffff);
});

test("rdp blend and combiner", () => {
  const blended = blendPixels(0xff000080, 0x0000ffff, BLEND_ALPHA);
  const c = unpackRGBA(blended);
  assert.ok(c.r > 100 && c.r < 160);
  assert.ok(c.b > 100 && c.b < 160);
  const added = blendPixels(0x101010ff, 0x202020ff, BLEND_ADD);
  assert.equal(unpackRGBA(added).r, 0x30);
  const combined = combineColors(0xffffffff, 0x000000ff, 0x808080ff, 0x000000ff);
  assert.equal(unpackRGBA(combined).r, 128);
});

test("rdp fill rect scissor line display list", () => {
  const rdp = new Rdp(32, 32);
  rdp.clear(0x000000ff);
  rdp.setScissor(0, 0, 16, 16);
  rdp.fillRect(0, 0, 32, 32, 0xffffffff);
  assert.equal(rdp.getPixel(8, 8), 0xffffffff);
  assert.equal(rdp.getPixel(20, 20), 0x000000ff);
  rdp.setScissor(0, 0, 32, 32);
  const total = rdp.executeDisplayList([
    { type: "setFillColor", color: 0x00ff00ff },
    { type: "fillRect", x0: 20, y0: 20, x1: 24, y1: 24 },
    { type: "line", x0: 0, y0: 31, x1: 31, y1: 31, color: 0xff0000ff },
  ]);
  assert.ok(total > 0);
  assert.equal(rdp.getPixel(22, 22), 0x00ff00ff);
  assert.equal(rdp.getPixel(10, 31), 0xff0000ff);
});

test("texture formats decode", () => {
  const ia = decodeTexel(new Uint8Array([0xf8]), 0, TEX_FMT_IA, TEX_SIZE_8, null);
  assert.equal(unpackRGBA(ia).r, 255);
  assert.equal(unpackRGBA(ia).a, 0x88);
  const palette = new Uint16Array(256);
  palette[1] = rgbaTo5551(0xff0000ff);
  const ci = decodeTexel(new Uint8Array([0x10]), 0, TEX_FMT_CI, TEX_SIZE_4, palette);
  assert.equal(unpackRGBA(ci).r, 255);
  assert.equal(rgba5551ToRGBA(rgbaTo5551(0x00ff00ff)), 0x00ff00ff);
});

test("assembler labels directives pseudo", () => {
  const assembled = assemble(`
    li t0, 0x12345678
    la t1, data
    lw t2, 0(t1)
  done: j done
    nop
  data: .word 0xcafebabe
    .half 0x1234
    .byte 0x56
    .asciiz "hi"
  `, 0x80000400);
  assert.equal(assembled.words[0], 0x3c081234);
  assert.equal(assembled.words[1], 0x35085678);
  assert.ok(assembled.labels.has("data"));
  const dataOffset = assembled.labels.get("data") - 0x80000400;
  assert.equal(assembled.bytes[dataOffset], 0xca);
});

test("disassembler round trip basics", () => {
  const assembled = assemble("add t0, t1, t2\nsw t0, 16(sp)\nbeq t0, t1, 0x80000410\n", 0x80000400);
  assert.equal(disassemble(assembled.words[0], 0x80000400), "add $t0, $t1, $t2");
  assert.equal(disassemble(assembled.words[1], 0x80000404), "sw $t0, 16($sp)");
  assert.match(disassemble(assembled.words[2], 0x80000408), /^beq /);
  assert.equal(disassemble(0, 0), "nop");
});

test("vi timer raises interrupt and frames", () => {
  const system = createSystem({ rdramSize: 1024 * 1024 });
  system.vi.vSync = 10;
  system.vi.vIntr = 5;
  system.vi.cyclesPerLine = 10;
  system.vi.tick(60);
  assert.notEqual(system.miIntr & MI_INTR_VI, 0);
  system.vi.tick(100);
  assert.ok(system.vi.frameCount >= 1);
});

test("ai queue and drain interrupt", () => {
  const system = createSystem({ rdramSize: 1024 * 1024 });
  system.bus.write32(0x5000, 0x1000f000);
  system.ai.queueBuffer(0x5000, 16);
  const samples = system.ai.readSamples(system.bus);
  assert.equal(samples[0].left, 0x1000);
  assert.equal(samples[0].right, -4096);
  system.ai.tick(10000000);
  assert.equal(system.ai.queue.length, 0);
});

test("controller pif poll via si dma", () => {
  const system = createSystem({ rdramSize: 1024 * 1024 });
  system.controllers[0].press("a");
  system.controllers[0].press("start");
  system.controllers[0].setStick(10, -20);
  const ram = system.bus.pifRam;
  ram.fill(0);
  ram[0] = 1;
  ram[1] = 4;
  ram[2] = 0x01;
  ram[7] = 0xfe;
  system.processPifCommands();
  const buttons = (ram[3] << 8) | ram[4];
  assert.notEqual(buttons & BUTTON_A, 0);
  assert.notEqual(buttons & BUTTON_START, 0);
  assert.equal(ram[5], 10);
  assert.equal(ram[6], 256 - 20);
});

test("savestate round trip", () => {
  const { system } = runSrc(`
    li t0, 1234
    lui t1, 0x8000
    sw t0, 0x100(t1)
  done: j done
    nop
  `, 50);
  system.rdp.fillRect(0, 0, 4, 4, 0xff0000ff);
  const state = system.saveState();
  const restored = createSystem({ rdramSize: 1024 * 1024 });
  restored.loadState(state);
  assert.equal(restored.cpu.getReg(8), 1234n);
  assert.equal(restored.bus.read32(0x100), 1234);
  assert.equal(restored.rdp.getPixel(1, 1), 0xff0000ff);
  assert.equal(restored.cpu.pc, system.cpu.pc);
});

test("debugger breakpoints and disassembly", () => {
  const system = createSystem({ rdramSize: 1024 * 1024 });
  const assembled = assemble(`
    li t0, 0
  loop:
    addi t0, t0, 1
    li t1, 5
    bne t0, t1, loop
    nop
  done: j done
    nop
  `, 0x80000400);
  system.loadProgram(assembled.bytes, 0x80000400);
  const dbg = createDebugger(system);
  dbg.addBreakpoint(assembled.labels.get("done"));
  const result = dbg.runUntilBreakpoint(1000);
  assert.equal(result.reason, "breakpoint");
  assert.equal(system.cpu.getReg(8), 5n);
  const lines = dbg.disassembleAt(0x80000400, 3);
  assert.equal(lines.length, 3);
  assert.match(lines[0].text, /addiu/);
  const dump = dbg.registerDump();
  assert.equal(dump.t0, "5");
});

test("util crc and rgba pack", () => {
  const bytes = new TextEncoder().encode("123456789");
  assert.equal(crc32(bytes), 0xcbf43926);
  const pixel = packRGBA(0x12, 0x34, 0x56, 0x78);
  assert.deepEqual(unpackRGBA(pixel), { r: 0x12, g: 0x34, b: 0x56, a: 0x78 });
});

test("boot from rom sets entry", () => {
  const system = createSystem({ rdramSize: 1024 * 1024 });
  const rom = new Uint8Array(0x2000);
  rom.set(buildCartridgeHeader({ name: "BOOT", bootAddress: 0x80000400 }));
  system.loadRom(rom);
  const entry = system.bootFromRom();
  assert.equal(entry, 0x80000400);
  assert.equal(system.cpu.pc, 0x80000400);
});

test("ll sc atomic pair", () => {
  const { system } = runSrc(`
    lui t3, 0x8000
    li t0, 77
    sw t0, 0(t3)
    ll t1, 0(t3)
    addi t1, t1, 1
    sc t1, 0(t3)
    lw t2, 0(t3)
  done: j done
    nop
  `);
  assert.equal(system.cpu.getReg(10), 78n);
});
