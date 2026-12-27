import test from "node:test";
import assert from "node:assert/strict";
import {
  Dreamcast, MemoryBus, RAM_BASE, assemble, disassemble,
  PowerVR, Texture, packRGBA, unpackRGBA, LIST_TRANSLUCENT,
  AICA, ADPCMEncoder, ADPCMDecoder, FMT_ADPCM, FMT_PCM16,
  GDROM, DMAC, Timers, MapleBus, MapleDevice, BTN_A, BTN_START,
  translateAddress, PageTable,
} from "../src/dreamcast/index.mjs";

function machine() {
  return new Dreamcast({ gpu: { width: 64, height: 64 } });
}
function runAsm(source, steps = 50) {
  const dc = machine();
  dc.loadAssembly(source);
  dc.runInstructions(steps);
  return dc;
}

test("memory map, mirroring, endianness", () => {
  const mem = new MemoryBus();
  mem.write32(RAM_BASE, 0x12345678);
  assert.equal(mem.read8(RAM_BASE), 0x78);
  assert.equal(mem.read16(RAM_BASE), 0x5678);
  assert.equal(mem.read32(0x8c000000), 0x12345678);
  assert.equal(mem.read32(0xac000000), 0x12345678);
  assert.equal(translateAddress(0x8c010000), 0x0c010000);
  mem.writeString(RAM_BASE + 16, "sata andagi");
  assert.equal(mem.readString(RAM_BASE + 16), "sata andagi");
  assert.equal(mem.search(RAM_BASE, 64, new Uint8Array([0x73, 0x61])), RAM_BASE + 16);
});

test("page table translate and protect", () => {
  const pt = new PageTable(4096);
  pt.map(0x1000, RAM_BASE, { writable: false });
  assert.equal(pt.translate(0x1004, "read"), RAM_BASE + 4);
  assert.throws(() => pt.translate(0x1004, "write"), /write protect/);
});

test("cpu arithmetic, logic, shifts", () => {
  const dc = runAsm(`
    mov #10, r1
    mov #3, r2
    add r2, r1
    sub r2, r1
    shll r1
    mov #0x0f, r3
    and r3, r1
    or r2, r1
    xor r2, r1
    not r1, r4
    nop
  `, 20);
  assert.equal(dc.cpu.r[1], 4);
  assert.equal(dc.cpu.r[4], (~4) >>> 0);
});

test("cpu loop with cmp and bf delay semantics", () => {
  const dc = runAsm(`
    mov #0, r1
    mov #5, r2
  loop:
    add #1, r1
    cmp/eq r2, r1
    bf loop
    nop
  done:
    nop
  `, 100);
  assert.equal(dc.cpu.r[1], 5);
});

test("cpu bra delay slot executes", () => {
  const dc = runAsm(`
    mov #0, r1
    bra target
    mov #7, r1
    mov #99, r1
  target:
    add #1, r1
    nop
  `, 20);
  assert.equal(dc.cpu.r[1], 8);
});

test("cpu bsr rts and stack", () => {
  const dc = runAsm(`
    mov #4, r1
    bsr double
    nop
    bra done
    nop
  double:
    add r1, r1
    rts
    nop
  done:
    nop
  `, 30);
  assert.equal(dc.cpu.r[1], 8);
});

test("cpu load store displacement and post-inc pre-dec", () => {
  const dc = machine();
  dc.memory.write32(RAM_BASE + 0x100, 0xdeadbeef);
  dc.loadAssembly(`
    mov.l @(data, pc), r2
    mov.l @(0, r2), r1
    mov.l r1, @(4, r2)
    mov.l @r2+, r3
    mov.l r3, @-r2
    bra done
    nop
    .align 4
  data:
    .long 0x0c000100
  done:
    nop
  `);
  dc.runInstructions(20);
  assert.equal(dc.cpu.r[1], 0xdeadbeef);
  assert.equal(dc.memory.read32(RAM_BASE + 0x104), 0xdeadbeef);
  assert.equal(dc.cpu.r[3], 0xdeadbeef);
});

test("cpu multiply mac and division step setup", () => {
  const dc = runAsm(`
    mov #6, r1
    mov #7, r2
    mul.l r2, r1
    sts macl, r3
    div0u
    nop
  `, 20);
  assert.equal(dc.cpu.r[3], 42);
  assert.equal(dc.cpu.T, false);
});

test("cpu FPU arithmetic and matrix inner product", () => {
  const dc = runAsm(`
    fldi1 fr1
    fldi1 fr2
    fadd fr2, fr1
    fmul fr1, fr1
    fsqrt fr1
    nop
  `, 20);
  assert.equal(dc.cpu.fr[1], 2);
  dc.cpu.fr.set([1, 0, 0, 0, 0, 1, 0, 0]);
  dc.loadAssembly("fipr fv0, fv4\nnop");
  dc.runInstructions(5);
  assert.equal(dc.cpu.fr[3], 0);
});

test("assembler labels data directives and disassembler roundtrip", () => {
  const result = assemble("start: mov #5, r1\nadd #2, r1\nbra start\nnop\n.word 0x1234\n.byte 7", 0x8c010000);
  assert.equal(result.labels.get("start"), 0x8c010000);
  assert.equal(result.bytes.length, 11);
  assert.match(disassemble(0xe105, 0), /mov #5, r1/);
  assert.match(disassemble(0x0009, 0), /nop/);
  assert.match(disassemble(0xf12c, 0), /fmov fr2, fr1/);
});

test("gpu triangle raster, z-buffer, texture, blend", () => {
  const gpu = new PowerVR({ width: 32, height: 32 });
  gpu.clear(packRGBA(0, 0, 0, 255));
  const texId = gpu.uploadTexture(99, Texture.checker(8, 8, packRGBA(255, 0, 0, 255), packRGBA(0, 255, 0, 255), 4));
  gpu.drawTriangleImmediate([
    { x: 2, y: 2, z: 0.5, u: 0, v: 0, color: 0xffffffff, screen: true },
    { x: 30, y: 2, z: 0.5, u: 1, v: 0, color: 0xffffffff, screen: true },
    { x: 2, y: 30, z: 0.5, u: 0, v: 1, color: 0xffffffff, screen: true },
  ], { textureId: texId });
  const center = unpackRGBA(gpu.getPixel(6, 6));
  assert.ok(center.r > 0 || center.g > 0, "textured pixel drawn " + JSON.stringify(center));
  assert.ok(gpu.pixelsDrawn > 50);
  const before = gpu.getPixel(6, 6);
  gpu.drawTriangleImmediate([
    { x: 0, y: 0, z: 0.9, color: packRGBA(0, 0, 255, 255), screen: true },
    { x: 32, y: 0, z: 0.9, color: packRGBA(0, 0, 255, 255), screen: true },
    { x: 0, y: 32, z: 0.9, color: packRGBA(0, 0, 255, 255), screen: true },
  ]);
  assert.equal(gpu.getPixel(6, 6), before, "farther triangle rejected by z");
  gpu.submitTriangle([
    { x: 0, y: 0, z: 0.1, color: packRGBA(255, 255, 255, 128), screen: true },
    { x: 32, y: 0, z: 0.1, color: packRGBA(255, 255, 255, 128), screen: true },
    { x: 0, y: 32, z: 0.1, color: packRGBA(255, 255, 255, 128), screen: true },
  ], { list: LIST_TRANSLUCENT });
  gpu.render();
  assert.equal(gpu.frameCount, 1);
  assert.ok(gpu.toPPM().length > 32 * 32 * 3);
});

test("gpu transform and tile bins", () => {
  const gpu = new PowerVR({ width: 64, height: 64 });
  const v = gpu.transformVertex({ x: 0, y: 0, z: 0, color: 0xffffffff });
  assert.equal(Math.round(v.x), 32);
  assert.equal(Math.round(v.y), 32);
  gpu.submitTriangle([
    { x: 0, y: 0, z: 0.5, screen: true }, { x: 10, y: 0, z: 0.5, screen: true }, { x: 0, y: 10, z: 0.5, screen: true },
  ]);
  const bins = gpu.tileBins();
  assert.ok(bins.bins.some((b) => b.length > 0));
});

test("aica tone, envelope, pan, adpcm roundtrip-ish", () => {
  const dc = machine();
  dc.audio.playTone(0, 440, 4410, { volume: 0.8, pan: -0.5 });
  const out = dc.audio.render(1024);
  assert.ok(out.left.some((s) => Math.abs(s) > 0.01));
  assert.equal(dc.audio.activeVoiceCount(), 1);
  const samples = new Int16Array(256);
  for (let i = 0; i < samples.length; i++) samples[i] = Math.round(Math.sin(i / 8) * 20000);
  const encoded = new ADPCMEncoder().encode(samples);
  const decoded = new ADPCMDecoder().decode(encoded);
  assert.equal(decoded.length, 256);
  assert.ok(Math.abs(decoded[100] - samples[100]) < 12000);
  dc.audio.loadSample(1, encoded, FMT_ADPCM, {});
  dc.audio.keyOn(1);
  const out2 = dc.audio.render(256);
  assert.ok(out2.left.length === 256);
});

test("aica 64 voices registers", () => {
  const dc = machine();
  assert.equal(dc.audio.voices.length, 64);
  dc.audio.writeVoiceRegister(3, 0x1c, (200 << 8) | 15);
  assert.ok(dc.audio.getVoice(3).volume > 0.7);
  dc.audio.writeRegister(0x2800, 128);
  assert.ok(Math.abs(dc.audio.masterVolume - 128 / 255) < 0.01);
});

test("gdrom sectors toc seek play", () => {
  const gd = new GDROM();
  const disc = new Uint8Array(2048 * 4);
  disc[2048] = 0xab;
  gd.insertDisc(disc);
  assert.equal(gd.readSector(1)[0], 0xab);
  assert.equal(gd.getTOC()[0], 1);
  assert.equal(gd.seek(2), 2);
  gd.play(0, 3);
  gd.tick(2);
  assert.equal(gd.currentLba, 2);
  const msf = gd.lbaToMsf(75);
  assert.equal(gd.msfToLba(msf.minutes, msf.seconds, msf.frames), 75);
});

test("dma copy and timers interrupt", () => {
  const mem = new MemoryBus();
  mem.write32(RAM_BASE, 0x11223344);
  mem.write32(RAM_BASE + 4, 0x55667788);
  const dma = new DMAC(mem);
  dma.configure(0, RAM_BASE, RAM_BASE + 0x100, 2, 2 << 10);
  assert.equal(dma.start(0), 8);
  assert.equal(mem.read32(RAM_BASE + 0x104), 0x55667788);
  const timers = new Timers();
  let fired = -1;
  timers.onInterrupt = (i) => { fired = i; };
  timers.start(0, 2, 0x20);
  timers.tick(100);
  assert.equal(fired, 0);
});

test("maple controller vmu keyboard", () => {
  const bus = new MapleBus();
  const pad = bus.getController(0);
  pad.press(BTN_A);
  pad.setAnalog(200, 40);
  pad.setTriggers(10, 250);
  assert.ok(pad.isPressed(BTN_A));
  assert.equal(pad.getCondition().analogX, 200);
  const vmu = new MapleDevice("vmu");
  bus.connect(0, vmu, 1);
  vmu.writeMemory(0, new Uint8Array([1, 2, 3]));
  assert.deepEqual(Array.from(vmu.readMemory(0, 3)), [1, 2, 3]);
  vmu.drawLcdPixel(0, 0, true);
  assert.ok(vmu.lcd[0] !== 0);
  const reply = bus.sendCommand(0, 0, 9);
  assert.equal(reply.response, 8);
  assert.equal(reply.data.length, 3);
});

test("machine savestate restore and debugger", () => {
  const dc = runAsm("mov #42, r1\nadd #1, r1\nnop", 5);
  dc.pressButton(0, BTN_START);
  const json = dc.saveStateJSON();
  dc.cpu.r[1] = 0;
  dc.loadStateJSON(json);
  assert.equal(dc.cpu.r[1], 43);
  assert.ok(dc.maple.getController(0).isPressed(BTN_START));
  const dbg = dc.createDebugger();
  assert.equal(dbg.evaluate("r1"), 43);
  assert.match(dbg.dumpMemory(RAM_BASE, 32), /0c000000/);
  assert.ok(dbg.disassembleHere(2).length === 2);
  dbg.addBreakpoint(dc.cpu.pc);
  assert.ok(dbg.breakpoints.has(dc.cpu.pc));
  assert.throws(() => dc.loadState({ magic: "nope" }), /magic/);
});

test("machine frame, mmio, stats", () => {
  const dc = machine();
  dc.loadAssembly("loop: bra loop\nnop");
  const result = dc.runFrame(100);
  assert.equal(result.frame, 1);
  assert.equal(dc.gpu.frameCount, 1);
  dc.memory.write32(0x005f8044, 0xff112233);
  assert.equal(dc.gpu.clearColor, 0xff112233);
  const stats = dc.stats();
  assert.ok(stats.cpuInstructions > 0);
});
