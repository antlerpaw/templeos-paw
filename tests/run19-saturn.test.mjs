import test from "node:test";
import assert from "node:assert/strict";
import {
  ADDR, CDBlock, CD_COMMAND, PAD_BUTTONS, SCSP, Saturn, VDP1, VDP2,
  assemble, buildIsoImage, createSaturn, disassemble, fadToMsf, msfToFad,
} from "../src/saturn/index.mjs";
const RAM = ADDR.workRamHigh;
function runProgram(source, maxSteps = 5000) {
  const system = createSaturn();
  const result = system.assembleAndLoad(source, RAM);
  system.reset(RAM, RAM + 0x80000);
  let steps = 0;
  while (!system.cpu.master.sleeping && steps < maxSteps) {
    system.cpu.master.step();
    steps++;
  }
  return { system, result, steps };
}
test("assembler loop computes sum 1..10 on SH-2", () => {
  const { system } = runProgram(`
    mov #0, r0
    mov #1, r1
    mov #11, r2
  loop:
    add r1, r0
    add #1, r1
    cmp/ge r2, r1
    bf loop
    sleep
  `);
  assert.equal(system.cpu.master.regs[0], 55);
  assert.equal(system.cpu.master.regs[1], 11);
  assert.equal(system.cpu.master.sleeping, true);
});
test("delay slots execute for bsr and rts", () => {
  const { system } = runProgram(`
    bsr sub
    mov #1, r3
    sleep
  sub:
    mov #42, r0
    rts
    mov #7, r4
  `);
  assert.equal(system.cpu.master.regs[0], 42);
  assert.equal(system.cpu.master.regs[3], 1);
  assert.equal(system.cpu.master.regs[4], 7);
});
test("pc-relative literal loads and data directives", () => {
  const { system } = runProgram(`
    mov.l @(pool,pc), r1
    mov.w @(wpool,pc), r2
    sleep
    .align 4
  pool:
    .long 0x12345678
  wpool:
    .word -5
  `);
  assert.equal(system.cpu.master.regs[1], 0x12345678);
  assert.equal(system.cpu.master.regs[2], 0xfffffffb);
});
test("load/store addressing modes and stack push/pop", () => {
  const { system } = runProgram(`
    mov #0x2a, r0
    mov.l r0, @-r15
    mov #0, r0
    mov.l @r15+, r3
    mov.l @(buf,pc), r1
    mov.b r3, @r1
    mov #0, r0
    mov.b @r1, r0
    mov.w r0, @(2,r1)
    mov #0, r0
    mov.w @(2,r1), r0
    mov r0, r4
    sleep
    .align 4
  buf:
    .long ${RAM + 0x1000}
  `);
  assert.equal(system.cpu.master.regs[3], 42);
  assert.equal(system.cpu.master.regs[0], 42);
  assert.equal(system.cpu.master.regs[4], 42);
  assert.equal(system.bus.read8(RAM + 0x1000), 42);
});
test("logic, shifts, rotate and conditional branch", () => {
  const { system } = runProgram(`
    mov #0x3c, r0
    mov #0x0f, r1
    and r1, r0
    shll2 r0
    mov #0x11, r2
    or r2, r0
    tst r1, r0
    bf nonzero
    mov #99, r3
  nonzero:
    shlr r0
    rotl r0
    sleep
  `);
  assert.equal(system.cpu.master.regs[3], 0);
  assert.equal(system.cpu.master.regs[0], 0x30);
});
test("multiply, mac.w and double multiply", () => {
  const system = createSaturn();
  const src = `
    mov #6, r1
    mov #7, r2
    mul.l r1, r2
    sts macl, r0
    mov.l @(adata,pc), r3
    mov.l @(bdata,pc), r4
    clrmac
    mac.w @r3+, @r4+
    sts macl, r5
    mov #-3, r6
    mov #5, r7
    dmuls.l r6, r7
    sts macl, r8
    sts mach, r9
    sleep
    .align 4
  adata:
    .long ${RAM + 0x2000}
  bdata:
    .long ${RAM + 0x2004}
  `;
  system.assembleAndLoad(src, RAM);
  system.bus.write16(RAM + 0x2000, 9);
  system.bus.write16(RAM + 0x2004, 11);
  system.reset(RAM, RAM + 0x80000);
  for (let i = 0; i < 100 && !system.cpu.master.sleeping; i++) system.cpu.master.step();
  assert.equal(system.cpu.master.regs[0], 42);
  assert.equal(system.cpu.master.regs[5], 99);
  assert.equal(system.cpu.master.regs[8], 0xfffffff1);
  assert.equal(system.cpu.master.regs[9], 0xffffffff);
});
test("trapa exception enters handler through vbr and returns with rte", () => {
  const system = createSaturn();
  const table = RAM + 0x4000;
  const handler = RAM + 0x5000;
  system.assembleAndLoad(`
    mov.l @(vbrval,pc), r1
    ldc r1, vbr
    trapa #3
    add #1, r0
    sleep
    .align 4
  vbrval:
    .long ${table}
  `, RAM);
  system.assembleAndLoad(`
    mov #77, r0
    rte
    nop
  `, handler);
  system.bus.write32(table + (32 + 3) * 4, handler);
  system.reset(RAM, RAM + 0x80000);
  for (let i = 0; i < 100 && !system.cpu.master.sleeping; i++) system.cpu.master.step();
  assert.equal(system.cpu.master.regs[0], 78);
  assert.equal(system.cpu.master.exceptionCount, 1);
});
test("illegal instruction raises exception vector 4", () => {
  const system = createSaturn();
  const table = RAM + 0x4000;
  const handler = RAM + 0x5000;
  system.assembleAndLoad(".word 0xffff\nsleep\n", RAM);
  system.assembleAndLoad("mov #5, r0\nsleep\n", handler);
  system.bus.write32(table + 4 * 4, handler);
  system.reset(RAM, RAM + 0x80000);
  system.cpu.master.vbr = table;
  for (let i = 0; i < 100 && !system.cpu.master.sleeping; i++) system.cpu.master.step();
  assert.equal(system.cpu.master.regs[0], 5);
  assert.equal(system.cpu.master.lastException.vector, 4);
});
test("assembler labels, ascii, fill and disassembler roundtrip forms", () => {
  const result = assemble(`
    start: mov #1, r0
    bra start
    nop
    msg: .asciz "paw"
    .fill 3, 0xaa
  `, RAM);
  assert.equal(result.labels.start, RAM);
  assert.equal(new TextDecoder().decode(result.bytes.subarray(6, 9)), "paw");
  assert.equal(result.bytes[10], 0xaa);
  assert.equal(disassemble(0xe12a, RAM), "mov #42, r1");
  assert.equal(disassemble(0x0009, RAM), "nop");
  assert.match(disassemble(0xaffe, RAM), /^bra /);
  assert.throws(() => assemble("frobnicate r0", RAM), /unknown instruction/);
});
test("dual SH-2 slave runs independently when enabled", () => {
  const system = createSaturn();
  system.assembleAndLoad("mov #1, r0\nsleep\n", RAM);
  system.assembleAndLoad("mov #2, r0\nsleep\n", RAM + 0x1000);
  system.reset(RAM, RAM + 0x80000);
  system.enableSlave(RAM + 0x1000, RAM + 0x70000);
  for (let i = 0; i < 20; i++) system.cpu.stepBoth();
  assert.equal(system.cpu.master.regs[0], 1);
  assert.equal(system.cpu.slave.regs[0], 2);
  assert.equal(system.cpu.slaveEnabled, true);
});
test("DMA copies memory, fill works and completion raises interrupt", () => {
  const system = createSaturn();
  for (let i = 0; i < 64; i++) system.bus.write8(RAM + i, i ^ 0x5a);
  let completed = false;
  system.dma.channel(0).onComplete = () => { completed = true; };
  const moved = system.dma.transfer(0, RAM, RAM + 0x1000, 64, { unit: 4 });
  assert.equal(moved, 64);
  assert.equal(completed, true);
  for (let i = 0; i < 64; i++) assert.equal(system.bus.read8(RAM + 0x1000 + i), i ^ 0x5a);
  system.dma.channel(1).fill(RAM + 0x2000, 32, 0xabcd, 2);
  assert.equal(system.bus.read16(RAM + 0x2000), 0xabcd);
  assert.equal(system.bus.read16(RAM + 0x201e), 0xabcd);
});
test("timers fire compare events and pad edges are tracked", () => {
  const system = createSaturn();
  let fired = 0;
  system.frt.configure({ compareA: 10, prescaler: 2, enabled: true });
  system.frt.onCompareA = () => { fired++; };
  system.frt.tick(20);
  assert.equal(system.frt.counter, 10);
  assert.equal(fired, 1);
  system.pressPad(0, "a");
  system.pressPad(0, "start");
  assert.equal(system.pads[0].buttons, PAD_BUTTONS.a | PAD_BUTTONS.start);
  assert.equal(system.pads[0].wasPressed("a"), true);
  const poll = system.pads[0].poll();
  assert.equal(poll[0], 0x02);
  system.releasePad(0, "a");
  assert.equal(system.pads[0].wasReleased("a"), true);
  system.pads[0].setAnalog(255, 0);
  const vector = system.pads[0].directionVector();
  assert.ok(vector.x > 0.5 && vector.y < -0.5);
});
test("VDP1 sprite rasterizes textured pixels with palette and flip", () => {
  const vdp1 = new VDP1({ width: 64, height: 64 });
  vdp1.paletteProvider = (index) => index === 1 ? 0x7c00 : 0x03e0;
  for (let i = 0; i < 32; i++) vdp1.vram[0x1000 + i] = 0x11;
  vdp1.vram[0x1000] = 0x21;
  const drawn = vdp1.drawSprite({
    x: 10, y: 12, width: 8, height: 8, charAddress: 0x1000,
    charWidth: 8, charHeight: 8, pmode: 0, priority: 3,
  });
  assert.equal(drawn, 64);
  assert.equal(vdp1.getPixel(10, 12), 0x03e0);
  assert.equal(vdp1.getPixel(11, 12), 0x7c00);
  assert.equal(vdp1.getPixel(17, 19), 0x7c00);
  assert.equal(vdp1.countNonZero(), 64);
});
test("VDP1 polygon, line, clip and half transparency", () => {
  const vdp1 = new VDP1({ width: 64, height: 64 });
  const filled = vdp1.drawPolygon([
    { x: 5, y: 5 }, { x: 30, y: 5 }, { x: 30, y: 25 }, { x: 5, y: 25 },
  ], { color: 0x001f, priority: 1 });
  assert.ok(filled > 400);
  assert.equal(vdp1.getPixel(10, 10), 0x001f);
  vdp1.setUserClip(0, 0, 15, 63);
  vdp1.drawRect(20, 40, 10, 10, { color: 0x7c00 });
  assert.equal(vdp1.getPixel(25, 45), 0);
  vdp1.setUserClip(0, 0, 63, 63);
  vdp1.drawLine(0, 40, 63, 40, { color: 0x03e0 });
  assert.equal(vdp1.getPixel(32, 40), 0x03e0);
  vdp1.drawRect(10, 10, 4, 4, { color: 0x7c00, halfTransparent: true });
  const blended = vdp1.getPixel(11, 11);
  assert.ok(((blended >>> 10) & 31) > 5 && (blended & 31) > 5);
});
test("VDP1 command list executes local coord, polygon and end", () => {
  const vdp1 = new VDP1({ width: 64, height: 64 });
  vdp1.writeCommand(0, { type: 8, xa: 4, ya: 4 });
  vdp1.writeCommand(32, {
    type: 3, color: 0x03e0, xa: 0, ya: 0, xb: 20, yb: 0, xc: 20, yc: 20, xd: 0, yd: 20,
  });
  vdp1.writeCommand(64, { type: 0, end: true });
  const count = vdp1.drawCommandList(0);
  assert.equal(count, 2);
  assert.equal(vdp1.getPixel(10, 10), 0x03e0);
  assert.equal(vdp1.getPixel(2, 2), 0);
});
test("VDP1 distorted sprite maps texture through quad", () => {
  const vdp1 = new VDP1({ width: 64, height: 64 });
  vdp1.paletteProvider = () => 0x7fff;
  for (let i = 0; i < 32; i++) vdp1.vram[0x2000 + i] = 0x11;
  const drawn = vdp1.drawDistortedSprite([
    { x: 10, y: 10 }, { x: 40, y: 5 }, { x: 45, y: 35 }, { x: 5, y: 40 },
  ], { charAddress: 0x2000, charWidth: 8, charHeight: 8, pmode: 0 });
  assert.ok(drawn > 500);
  assert.equal(vdp1.getPixel(25, 20), 0x7fff);
});
test("VDP2 tile layer renders, scrolls and respects priority", () => {
  const vdp2 = new VDP2({ width: 64, height: 64 });
  vdp2.setPalette(1, 0x03e0);
  vdp2.setPalette(2, 0x7c00);
  vdp2.layers.nbg0.configure({ enabled: true, priority: 2, mapAddress: 0, charAddress: 0x1000 });
  vdp2.layers.nbg1.configure({ enabled: true, priority: 5, mapAddress: 0x4000, charAddress: 0x2000 });
  vdp2.writeCharPattern(0x1000, new Array(64).fill(1), 0);
  vdp2.writeCharPattern(0x2000, new Array(64).fill(2), 0);
  vdp2.writeTile("nbg0", 0, 0, 0);
  vdp2.writeTile("nbg0", 1, 0, 1);
  vdp2.writeTile("nbg1", 0, 0, 0);
  vdp2.render(null);
  assert.equal(vdp2.getPixel(0, 0), 0xff0000ff);
  vdp2.layers.nbg1.enabled = false;
  vdp2.render(null);
  assert.equal(vdp2.getPixel(0, 0), 0xff00ff00);
  vdp2.layers.nbg0.scrollX = 8;
  vdp2.render(null);
  assert.equal(vdp2.getPixel(0, 0), 0xff000000);
});
test("VDP2 rotation layer samples affine-transformed tiles", () => {
  const vdp2 = new VDP2({ width: 64, height: 64 });
  vdp2.setPalette(1, 0x001f);
  vdp2.layers.rbg0.configure({ enabled: true, priority: 4, mapAddress: 0, charAddress: 0x1000 });
  vdp2.writeCharPattern(0x1000, new Array(64).fill(1), 0);
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) vdp2.writeTile("rbg0", x, y, 0);
  vdp2.rotateLayer("rbg0", Math.PI / 4, 1, 32, 32);
  const color = vdp2.sampleLayer(vdp2.layers.rbg0, 32, 32);
  assert.equal(color, 0x001f);
  vdp2.render(null);
  assert.ok(vdp2.countColor(0xffff0000) > 100);
});
test("VDP2 composites VDP1 sprites above background by priority", () => {
  const system = createSaturn({ width: 64, height: 64 });
  system.vdp2.setPalette(1, 0x03e0);
  system.vdp2.layers.nbg0.configure({ enabled: true, priority: 2, mapAddress: 0, charAddress: 0x1000 });
  system.vdp2.writeCharPattern(0x1000, new Array(64).fill(1), 0);
  system.vdp2.writeTile("nbg0", 0, 0, 0);
  system.vdp1.drawRect(0, 0, 8, 8, { color: 0x7c00, priority: 1 });
  system.vdp1.swapBuffers();
  system.vdp2.spritePriority = 6;
  system.vdp2.render(system.vdp1);
  assert.equal(system.vdp2.getPixel(0, 0), 0xff0000ff);
  system.vdp2.spritePriority = 1;
  system.vdp2.render(system.vdp1);
  assert.equal(system.vdp2.getPixel(0, 0), 0xff00ff00);
});
test("SCSP PCM voice with ADSR renders audible stereo and releases", () => {
  const scsp = new SCSP({ sampleRate: 44100 });
  scsp.generateWaveform(0, "sine", 256, 1);
  scsp.keyOn(0, {
    sampleAddress: 0, loopStart: 0, loopEnd: 256, loopMode: 1,
    frequency: 440, totalLevel: 0.9, pan: -0.5,
    envelope: { attack: 0.05, decay1: 0.001, sustainLevel: 0.8, release: 0.01 },
  });
  const { left, right } = scsp.render(4410);
  const peak = Math.max(...left.map(Math.abs));
  assert.ok(peak > 0.1);
  assert.ok(Math.max(...left.map(Math.abs)) > Math.max(...right.map(Math.abs)));
  assert.equal(scsp.activeVoiceCount(), 1);
  scsp.keyOff(0);
  scsp.render(44100);
  assert.equal(scsp.activeVoiceCount(), 0);
});
test("SCSP FM modulation, noise and filter produce bounded output", () => {
  const scsp = new SCSP({ sampleRate: 22050 });
  scsp.generateWaveform(0, "sine", 256, 1);
  scsp.keyOn(1, {
    format: "fm-sine", frequency: 220, loopEnd: 256, loopMode: 1,
    totalLevel: 0.8, envelope: { attack: 0.1, sustainLevel: 1 },
  });
  scsp.keyOn(0, {
    sampleAddress: 0, loopEnd: 256, loopMode: 1, frequency: 440,
    fmModulator: 1, fmDepth: 2, filterCutoff: 0.5, totalLevel: 0.8,
    envelope: { attack: 0.1, sustainLevel: 1 },
  });
  scsp.keyOn(2, {
    noise: true, frequency: 880, loopEnd: 256, loopMode: 1,
    totalLevel: 0.2, envelope: { attack: 0.1, sustainLevel: 1 },
  });
  const mono = scsp.renderMono(4096);
  assert.ok(mono.some((value) => Math.abs(value) > 0.01));
  assert.ok(mono.every((value) => Math.abs(value) <= 1));
  assert.equal(scsp.activeVoiceCount(), 3);
});
test("SCSP registers key on a voice through MMIO-style writes", () => {
  const system = createSaturn();
  system.scsp.generateWaveform(0, "square", 128, 1);
  system.bus.write16(ADDR.scspRegs + 3 * 2, 128);
  system.bus.write16(ADDR.scspRegs + 7 * 2, 0);
  system.bus.write16(ADDR.scspRegs + 0 * 2, 0x8000 | (1 << 5));
  assert.equal(system.scsp.voice(0).keyOnState, true);
  const audio = system.renderAudio(1024);
  assert.ok(audio.left.some((value) => Math.abs(value) > 0.001));
});
test("CD block loads ISO, lists files, reads file and routes sectors", () => {
  const image = buildIsoImage({ "HELLO.TXT": "hello saturn", "DATA.BIN": new Uint8Array([1, 2, 3, 4]) });
  const cd = new CDBlock();
  const info = cd.loadDisc(image);
  assert.ok(info.sectorCount >= 22);
  const entry = cd.findFile("HELLO.TXT");
  assert.ok(entry);
  assert.equal(new TextDecoder().decode(cd.readFile("HELLO.TXT")), "hello saturn");
  assert.deepEqual([...cd.readFile("DATA.BIN")], [1, 2, 3, 4]);
  cd.play(16, 19);
  cd.tick(4);
  assert.ok(cd.partitions[0].size >= 3);
  const result = cd.executeCommand(CD_COMMAND.getSectorNumber, [0, 0, 0, 0]);
  assert.ok(result.results[1] >= 3);
  cd.executeCommand(CD_COMMAND.getSectorData, [0, 0, 1, 0]);
  const bytes = cd.readTransferBytes(16);
  assert.equal(bytes[1], 0x43);
  assert.equal(fadToMsf(0).seconds, 2);
  assert.equal(msfToFad(0, 2, 0), 0);
});
test("CD audio track plays samples and TOC reports tracks", () => {
  const image = new Uint8Array(2048 * 4);
  for (let i = 0; i < 1024; i++) {
    const value = Math.round(Math.sin(i / 16) * 20000);
    image[2048 * 2 + i * 2] = value & 0xff;
    image[2048 * 2 + i * 2 + 1] = (value >>> 8) & 0xff;
  }
  const cd = new CDBlock();
  cd.loadDisc(image, [
    { type: "data", startFad: 0, lengthSectors: 2 },
    { type: "audio", startFad: 2, lengthSectors: 2 },
  ]);
  assert.equal(cd.getToc().length, 2);
  assert.equal(cd.getToc()[1].type, "audio");
  cd.play(2, 3);
  const samples = cd.getAudioSamples(512);
  assert.ok(samples.some((value) => Math.abs(value) > 0.1));
});
test("savestate roundtrip restores cpu, memory, video and sound", () => {
  const { system } = runProgram("mov #123, r0\nmov #7, r1\nsleep\n");
  system.bus.write8(RAM + 0x3000, 0x5a);
  system.vdp2.setPalette(3, 0x1234);
  system.vdp1.drawRect(2, 3, 4, 4, { color: 0x7c00 });
  system.scsp.generateWaveform(0, "sine", 64, 1);
  system.scsp.keyOn(5, { sampleAddress: 0, loopEnd: 64, loopMode: 1, frequency: 330 });
  system.frameCount = 17;
  const saved = system.saveState();
  system.cpu.master.regs[0] = 0;
  system.bus.write8(RAM + 0x3000, 0);
  system.vdp2.setPalette(3, 0);
  system.vdp1.clear(0);
  system.scsp.allSoundOff();
  system.frameCount = 0;
  assert.equal(system.loadState(saved), true);
  assert.equal(system.cpu.master.regs[0], 123);
  assert.equal(system.bus.read8(RAM + 0x3000), 0x5a);
  assert.equal(system.vdp2.getPalette(3), 0x1234);
  assert.equal(system.vdp1.getPixel(3, 4), 0x7c00);
  assert.equal(system.scsp.voice(5).frequency, 330);
  assert.equal(system.frameCount, 17);
  const tampered = saved.replace('"frameCount":17', '"frameCount":18');
  assert.throws(() => system.loadState(tampered), /checksum/);
});
test("debugger breakpoints, watchpoints, step-over and dumps", () => {
  const system = createSaturn();
  const result = system.assembleAndLoad(`
    bsr sub
    nop
    sleep
  sub:
    mov #9, r0
    rts
    nop
  `, RAM);
  system.reset(RAM, RAM + 0x80000);
  system.debugger.addBreakpoint(result.labels.sub);
  const hit = system.debugger.runUntilBreakpoint(100);
  assert.equal(hit.reason, "breakpoint");
  assert.equal(hit.pc, result.labels.sub);
  const watch = system.debugger.addWatchpoint(RAM + 0x4000, 4, "write");
  system.bus.write32(RAM + 0x4000, 0xdeadbeef);
  assert.equal(watch.hits.length, 1);
  assert.match(system.debugger.dumpRegisters(), /pc=/);
  assert.match(system.debugger.formatDisassembly(RAM, 2), /bsr/);
  assert.match(system.debugger.dumpMemory(RAM + 0x4000, 16), /de ad be ef/);
  const system2 = createSaturn();
  system2.assembleAndLoad("bsr sub\nnop\nsleep\nsub:\nmov #3, r0\nrts\nnop\n", RAM);
  system2.reset(RAM, RAM + 0x80000);
  const over = system2.debugger.stepOver();
  assert.equal(system2.cpu.master.regs[0], 3);
  assert.ok(over.steps >= 3);
});
test("MMIO routes palette, pad and SCU DMA registers", () => {
  const system = createSaturn();
  system.bus.write16(ADDR.vdp2Cram + 2, 0x03e0);
  assert.equal(system.vdp2.getPalette(1), 0x03e0);
  system.pressPad(0, "b");
  const padByte = system.bus.read8(ADDR.smpc + 0x42);
  assert.equal(padByte & 0x02, 0);
  for (let i = 0; i < 16; i++) system.bus.write8(RAM + i, 0xa0 + i);
  system.bus.write32(ADDR.scuRegs + 0, RAM);
  system.bus.write32(ADDR.scuRegs + 4, RAM + 0x1000);
  system.bus.write32(ADDR.scuRegs + 8, 16);
  system.bus.write32(ADDR.scuRegs + 12, 1 | (2 << 4) | (2 << 8) | (2 << 10));
  system.dma.tick(1024);
  assert.equal(system.bus.read8(RAM + 0x1000), 0xa0);
  assert.equal(system.bus.read8(RAM + 0x100f), 0xaf);
});
test("runFrame raises vblank interrupt into guest handler", () => {
  const system = createSaturn({ width: 64, height: 48 });
  const table = RAM + 0x4000;
  const handler = RAM + 0x5000;
  const counter = RAM + 0x6000;
  system.assembleAndLoad(`
    mov.l @(vbrval,pc), r1
    ldc r1, vbr
    mov #0, r1
    ldc r1, sr
  idle:
    bra idle
    nop
    .align 4
  vbrval:
    .long ${table}
  `, RAM);
  system.assembleAndLoad(`
    mov.l @(counter,pc), r1
    mov.l @r1, r2
    add #1, r2
    mov.l r2, @r1
    rte
    nop
    .align 4
  counter:
    .long ${counter}
  `, handler);
  system.bus.write32(table + 0x40 * 4, handler);
  system.reset(RAM, RAM + 0x80000);
  system.runFrame();
  assert.ok(system.bus.read32(counter) >= 1);
  assert.equal(system.frameCount, 1);
});
test("full system frame renders background and audio together", () => {
  const system = new Saturn({ width: 64, height: 64 });
  system.assembleAndLoad("idle:\nbra idle\nnop\n", RAM);
  system.reset(RAM, RAM + 0x80000);
  system.vdp2.backColor = 0x001f;
  system.scsp.generateWaveform(0, "triangle", 128, 1);
  system.scsp.keyOn(0, { sampleAddress: 0, loopEnd: 128, loopMode: 1, frequency: 262 });
  const { frame } = system.runFrame();
  assert.equal(frame[0], 0xffff0000);
  const audio = system.renderAudio(735);
  assert.equal(audio.left.length, 735);
  assert.ok(audio.left.some((value) => value !== 0));
});
