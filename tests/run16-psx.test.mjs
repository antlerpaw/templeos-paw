import test from 'node:test';
import assert from 'node:assert/strict';
import {
  Psx, Bus, Cpu, Gte, Gpu, Spu, CdRom, Dma, Timers, Sio0,
  assemble, disassemble, decodeAdpcmBlock, encodeAdpcmBlock,
  msfToLba, lbaToMsf, binToBcd, bcdToBin, PAD_BUTTONS,
  DMA_CHANNELS, makeExeHeader, IRQ,
} from '../src/psx/index.mjs';

function runAsm(source, steps = 200) {
  const psx = new Psx();
  const prog = assemble(source, 0x80010000);
  psx.loadRaw(prog.bytes, 0x80010000, prog.entry);
  psx.cpu.regs[29] = 0x801fff00;
  psx.cpu.run(steps);
  return psx;
}
function gp0(gpu, words) {
  for (const w of words) gpu.writeGp0(w >>> 0);
}
function vertex(x, y) {
  return ((x & 0xffff) | ((y & 0xffff) << 16)) >>> 0;
}

test('bus mirrors RAM and maps scratchpad/BIOS', () => {
  const bus = new Bus();
  bus.write32(0x80000100, 0xdeadbeef);
  assert.equal(bus.read32(0xa0000100), 0xdeadbeef);
  assert.equal(bus.read32(0x00000100), 0xdeadbeef);
  bus.write8(0x1f800000, 0x42);
  assert.equal(bus.read8(0x9f800000), 0x42);
  bus.loadBios(new Uint8Array([1, 2, 3, 4]));
  assert.equal(bus.read32(0xbfc00000), 0x04030201);
  bus.write32(0xbfc00000, 0xffffffff);
  assert.equal(bus.read32(0xbfc00000), 0x04030201);
});

test('bus IRQ controller acknowledges with mask write', () => {
  const bus = new Bus();
  bus.write32(0x1f801074, 1 << IRQ.VBLANK);
  bus.raiseIrq(IRQ.VBLANK);
  assert.equal(bus.irqPending(), true);
  bus.write32(0x1f801070, ~(1 << IRQ.VBLANK));
  assert.equal(bus.irqPending(), false);
});

test('cpu arithmetic, loop and memory', () => {
  const psx = runAsm(`
    li $t0, 0
    li $t1, 1
    li $t2, 11
  loop:
    addu $t0, $t0, $t1
    addiu $t1, $t1, 1
    bne $t1, $t2, loop
    nop
    li $t3, 0x80020000
    sw $t0, 0($t3)
  halt:
    j halt
    nop
  `, 300);
  assert.equal(psx.cpu.regs[8], 55);
  assert.equal(psx.bus.read32(0x80020000), 55);
});

test('cpu load delay slot: next instruction sees old value', () => {
  const psx = runAsm(`
    li $t3, 0x80020000
    li $t0, 123
    sw $t0, 0($t3)
    li $t0, 7
    lw $t0, 0($t3)
    move $t1, $t0
    nop
  halt:
    j halt
    nop
  `, 100);
  assert.equal(psx.cpu.regs[9], 7);
  assert.equal(psx.cpu.regs[8], 123);
});

test('cpu branch delay slot executes', () => {
  const psx = runAsm(`
    li $t0, 0
    j skip
    addiu $t0, $t0, 5
    addiu $t0, $t0, 100
  skip:
    addiu $t0, $t0, 1
  halt:
    j halt
    nop
  `, 50);
  assert.equal(psx.cpu.regs[8], 6);
});

test('cpu mult/div hi-lo and shifts', () => {
  const psx = runAsm(`
    li $t0, -6
    li $t1, 7
    mult $t0, $t1
    mflo $t2
    mfhi $t3
    li $t4, 100
    li $t5, 7
    div $t4, $t5
    mflo $t6
    mfhi $t7
    li $s0, 0x80000000
    sra $s1, $s0, 4
    srl $s2, $s0, 4
  halt:
    j halt
    nop
  `, 100);
  assert.equal(psx.cpu.regs[10], -42);
  assert.equal(psx.cpu.regs[11], -1);
  assert.equal(psx.cpu.regs[14], 14);
  assert.equal(psx.cpu.regs[15], 2);
  assert.equal(psx.cpu.regs[17], -0x08000000);
  assert.equal(psx.cpu.regs[18], 0x08000000);
});

test('cpu unaligned lwl/lwr and swl/swr roundtrip', () => {
  const psx = runAsm(`
    li $t3, 0x80020000
    li $t0, 0x11223344
    sw $t0, 0($t3)
    li $t1, 0
    lwl $t1, 2($t3)
    lwr $t1, 1($t3)
    nop
    li $t2, 0xaabbccdd
    swl $t2, 6($t3)
    swr $t2, 5($t3)
  halt:
    j halt
    nop
  `, 100);
  assert.equal(psx.cpu.regs[9] >>> 0, 0x22112233);
  assert.equal(psx.bus.read32(0x80020004) >>> 0, 0xbbccddcc);
});

test('cpu syscall exception goes to handler with EPC', () => {
  const psx = new Psx();
  const handler = assemble(`
    mfc0 $k0, $14
    nop
    addiu $k0, $k0, 4
    jr $k0
    rfe
  `, 0x80000080);
  psx.loadRaw(handler.bytes, 0x80000080);
  const prog = assemble(`
    li $t0, 1
    syscall 0
    li $t0, 2
  halt:
    j halt
    nop
  `, 0x80010000);
  psx.loadRaw(prog.bytes, 0x80010000, prog.entry);
  psx.cpu.cop0[12] &= ~(1 << 22);
  psx.cpu.run(100);
  assert.equal(psx.cpu.regs[8], 2);
});

test('cpu overflow raises exception', () => {
  const psx = new Psx();
  const prog = assemble(`
    li $t0, 0x7fffffff
    addi $t0, $t0, 1
  halt:
    j halt
    nop
  `, 0x80010000);
  psx.loadRaw(prog.bytes, 0x80010000, prog.entry);
  psx.cpu.run(20);
  assert.equal((psx.cpu.cause >> 2) & 0x1f, 12);
  assert.equal(psx.cpu.regs[8], 0x7fffffff);
});

test('assembler labels, directives, disassembler roundtrip', () => {
  const prog = assemble(`
    .globl main
  main:
    addiu $t0, $zero, 5
    beq $t0, $t1, main
    nop
    .word 0x12345678
    msg: .asciiz "hi"
  `, 0x80010000);
  assert.equal(prog.labels.get('main'), 0x80010000);
  const word = prog.bytes[0] | (prog.bytes[1] << 8) | (prog.bytes[2] << 16) | (prog.bytes[3] << 24);
  assert.match(disassemble(word >>> 0, 0x80010000), /addiu \$t0, \$zero, 5/);
  const beqWord = (prog.bytes[4] | (prog.bytes[5] << 8) | (prog.bytes[6] << 16) | (prog.bytes[7] << 24)) >>> 0;
  assert.match(disassemble(beqWord, 0x80010004), /beq \$t0, \$t1, 0x80010000/);
  assert.equal(prog.bytes[16], 0x68);
  assert.equal(prog.bytes[18], 0);
});

test('gte RTPS projects a vertex', () => {
  const gte = new Gte();
  gte.setMatrix(0, [[0x1000, 0, 0], [0, 0x1000, 0], [0, 0, 0x1000]]);
  gte.ctrl[5] = 0;
  gte.ctrl[6] = 0;
  gte.ctrl[7] = 0x400;
  gte.ctrl[24] = 160 << 16;
  gte.ctrl[25] = 120 << 16;
  gte.ctrl[26] = 320;
  gte.setVec(0, 0x100, 0x80, 0);
  gte.execute(0x4a080001);
  const sxy = gte.readData(14);
  const sx = sxy & 0xffff;
  const sy = (sxy >> 16) & 0xffff;
  assert.ok(sx > 160 && sx < 320, `sx=${sx}`);
  assert.ok(sy > 120 && sy < 240, `sy=${sy}`);
  assert.equal(gte.readData(19) & 0xffff, 0x400);
});

test('gte NCLIP sign and AVSZ3', () => {
  const gte = new Gte();
  gte.writeData(12, vertex(0, 0));
  gte.writeData(13, vertex(10, 0));
  gte.writeData(14, vertex(0, 10));
  gte.execute(0x4a000006);
  assert.ok(gte.readData(24) > 0);
  gte.data[17] = 300;
  gte.data[18] = 300;
  gte.data[19] = 300;
  gte.ctrl[29] = 0x556;
  gte.execute(0x4a00002d);
  assert.equal(gte.readData(7), 300);
});

test('gte lighting NCS produces non-black colour', () => {
  const gte = new Gte();
  gte.setMatrix(1, [[0x1000, 0, 0], [0, 0x1000, 0], [0, 0, 0x1000]]);
  gte.setMatrix(2, [[0x1000, 0, 0], [0, 0x1000, 0], [0, 0, 0x1000]]);
  gte.ctrl[13] = 0x100;
  gte.ctrl[14] = 0x100;
  gte.ctrl[15] = 0x100;
  gte.setVec(0, 0x800, 0, 0);
  gte.writeData(6, 0x20000000);
  gte.execute(0x4a08001e);
  const rgb = gte.readData(22) >>> 0;
  assert.ok((rgb & 0xff) > 0, `rgb=${rgb.toString(16)}`);
});

test('gpu flat triangle rasterises interior only', () => {
  const gpu = new Gpu();
  gp0(gpu, [0xe3000000, 0xe40401ff, 0xe5000000]);
  gp0(gpu, [0x20ff0000, vertex(10, 10), vertex(50, 10), vertex(10, 50)]);
  assert.notEqual(gpu.vramPixel(15, 15), 0);
  assert.equal(gpu.vramPixel(45, 45), 0);
  assert.equal(gpu.vramPixel(5, 5), 0);
});

test('gpu gouraud quad and line', () => {
  const gpu = new Gpu();
  gp0(gpu, [0xe3000000, 0xe40401ff, 0xe5000000]);
  gp0(gpu, [
    0x380000ff, vertex(0, 0),
    0x0000ff00, vertex(20, 0),
    0x00ff0000, vertex(0, 20),
    0x00ffffff, vertex(20, 20),
  ]);
  assert.notEqual(gpu.vramPixel(10, 10), 0);
  gp0(gpu, [0x4000ff00, vertex(30, 30), vertex(60, 30)]);
  assert.notEqual(gpu.vramPixel(45, 30), 0);
});

test('gpu textured rect with 4bpp CLUT and transparency', () => {
  const gpu = new Gpu();
  gp0(gpu, [0xe1000000, 0xe3000000, 0xe40401ff, 0xe5000000]);
  gpu.setVramPixel(0, 0, 0x1110);
  gpu.setVramPixel(0, 256, 0);
  gpu.setVramPixel(1, 256, 0x7fff);
  gp0(gpu, [0x64808080, vertex(100, 100), ((256 << 6) << 16) | 0, (8 << 16) | 8]);
  assert.notEqual(gpu.vramPixel(101, 100), 0);
  assert.equal(gpu.vramPixel(100, 100), 0);
});

test('gpu VRAM fill, copy, cpu transfer roundtrip', () => {
  const gpu = new Gpu();
  gp0(gpu, [0x020000ff, vertex(0, 0), (4 << 16) | 16]);
  assert.notEqual(gpu.vramPixel(8, 2), 0);
  gp0(gpu, [0x80000000, vertex(0, 0), vertex(64, 64), (4 << 16) | 16]);
  assert.notEqual(gpu.vramPixel(72, 66), 0);
  gp0(gpu, [0xa0000000, vertex(200, 200), (2 << 16) | 4]);
  gp0(gpu, [0x12345678, 0x9abcdef0, 0x11112222, 0x33334444]);
  assert.equal(gpu.vramPixel(200, 200), 0x5678);
  gp0(gpu, [0xc0000000, vertex(200, 200), (1 << 16) | 2]);
  assert.equal(gpu.readGp0() >>> 0, 0x12345678);
});

test('gpu display scanout returns RGBA frame', () => {
  const gpu = new Gpu();
  gpu.writeGp1(0x08000001);
  gpu.writeGp1(0x03000000);
  gpu.writeGp1(0x05000000);
  gp0(gpu, [0x02ffffff, vertex(0, 0), (16 << 16) | 320]);
  const frame = gpu.displayPixels();
  assert.equal(frame.width, 320);
  assert.equal(frame.height, 240);
  assert.equal(frame.data[0], 255);
  assert.equal(frame.data[3], 255);
});

test('spu ADPCM encode/decode approximates a sine', () => {
  const samples = new Int16Array(28);
  for (let i = 0; i < 28; i++) samples[i] = Math.round(Math.sin(i / 4) * 12000);
  const { block } = encodeAdpcmBlock(samples);
  const decoded = decodeAdpcmBlock(block);
  let error = 0;
  for (let i = 0; i < 28; i++) error += Math.abs(decoded.samples[i] - samples[i]);
  assert.ok(error / 28 < 2500, `avg error ${error / 28}`);
});

test('spu voice renders audible samples with envelope', () => {
  const spu = new Spu();
  const samples = new Int16Array(28 * 8);
  for (let i = 0; i < samples.length; i++) samples[i] = Math.round(Math.sin(i / 3) * 16000);
  let p1 = 0;
  let p2 = 0;
  for (let b = 0; b < 8; b++) {
    const flags = b === 7 ? 3 : 0;
    const enc = encodeAdpcmBlock(samples.subarray(b * 28, b * 28 + 28), p1, p2, flags);
    spu.writeRam(0x1000 + b * 16, enc.block);
    p1 = enc.prev1;
    p2 = enc.prev2;
  }
  spu.write16(0x1aa, 0xc000);
  spu.voices[0].volL = 0x3fff;
  spu.voices[0].volR = 0x3fff;
  spu.voices[0].pitch = 0x1000;
  spu.voices[0].startAddr = 0x1000;
  spu.voices[0].repeatAddr = 0x1000;
  spu.voices[0].adsrLo = 0x7f0f;
  spu.voices[0].adsrHi = 0x0000;
  spu.keyOn(1);
  const audio = spu.render(4410);
  let peak = 0;
  for (const s of audio) peak = Math.max(peak, Math.abs(s));
  assert.ok(peak > 0.05, `peak=${peak}`);
  spu.keyOff(1);
  spu.render(44100);
  assert.equal(spu.voices[0].active, false);
});

test('cdrom MSF/BCD conversions', () => {
  assert.equal(msfToLba(0, 2, 0), 0);
  assert.deepEqual(lbaToMsf(0), { m: 0, s: 2, f: 0 });
  assert.equal(bcdToBin(0x59), 59);
  assert.equal(binToBcd(59), 0x59);
  const lba = msfToLba(12, 34, 56);
  assert.deepEqual(lbaToMsf(lba), { m: 12, s: 34, f: 56 });
});

test('cdrom reads a data sector through command protocol', () => {
  const cd = new CdRom();
  const disc = new Uint8Array(2352 * 4);
  for (let i = 0; i < 2048; i++) disc[2352 + 24 + i] = i & 0xff;
  cd.loadDisc(disc, 2352);
  const send = (params, cmd) => {
    cd.write(0, 1, 0);
    for (const p of params) cd.write(2, 1, p);
    cd.write(1, 1, cmd);
  };
  cd.write(0, 1, 2);
  cd.write(3, 1, 7);
  send([0, 2, 1], 0x02);
  assert.equal(cd.read(1, 1), 0x02);
  cd.write(0, 1, 3);
  cd.write(3, 1, 7);
  send([], 0x06);
  cd.read(1, 1);
  cd.write(0, 1, 3);
  cd.write(3, 1, 7);
  cd.tick(cd.sectorPeriodCycles());
  assert.equal(cd.irqFlag, 1);
  cd.write(0, 1, 0);
  cd.write(3, 1, 0x80);
  assert.equal(cd.read(2, 1), 0);
  assert.equal(cd.read(2, 1), 1);
  assert.equal(cd.read(2, 1), 2);
  assert.equal(cd.readDataWord() >>> 0, 0x06050403);
});

test('cdrom GetTN/GetTD/ID responses', () => {
  const cd = new CdRom();
  cd.loadDisc(new Uint8Array(2352 * 150), 2352, [
    { number: 1, startLba: 0, type: 'data' },
    { number: 2, startLba: 75, type: 'audio' },
  ]);
  cd.write(0, 1, 0);
  cd.write(1, 1, 0x16);
  assert.deepEqual(cd.responseFifo, [0x02, 0x01, 0x02]);
  cd.responseFifo = [];
  cd.write(2, 1, 0x02);
  cd.write(1, 1, 0x17);
  assert.equal(cd.responseFifo[1], 0x00);
  assert.equal(cd.responseFifo[2], 0x03);
});

test('dma OTC builds reverse linked list', () => {
  const bus = new Bus();
  const dma = new Dma(bus);
  dma.dpcr |= 1 << (6 * 4 + 3);
  dma.write(6 * 16, 4, 0x80001000);
  dma.write(6 * 16 + 4, 4, 4);
  dma.write(6 * 16 + 8, 4, (1 << 24) | (1 << 28));
  assert.equal(bus.read32(0x80001000), 0x00000ffc);
  assert.equal(bus.read32(0x80000ff4), 0x00ffffff);
});

test('dma GPU linked list sends primitives', () => {
  const psx = new Psx();
  const words = [
    0x04020014,
    0x20ff0000, vertex(10, 10), vertex(50, 10), vertex(10, 50),
    0x00ffffff,
  ];
  words.forEach((w, i) => psx.bus.write32(0x80020000 + i * 4, w));
  psx.bus.write32(0x1f8010f0, 0x07654321 | 0x88888888);
  psx.bus.write32(0x1f8010a0, 0x80020000);
  psx.bus.write32(0x1f8010a8, (1 << 24) | (2 << 9) | 1);
  assert.notEqual(psx.gpu.vramPixel(15, 15), 0);
});

test('dma block transfer RAM to SPU and CD to RAM', () => {
  const psx = new Psx();
  psx.bus.write32(0x80020000, 0x11223344);
  psx.bus.write32(0x80020004, 0x55667788);
  psx.spu.write16(0x1a6, 0x1000 >> 3);
  psx.bus.write32(0x1f8010f0, 0x07654321 | 0x88888888);
  psx.bus.write32(0x1f8010c0, 0x80020000);
  psx.bus.write32(0x1f8010c4, 2);
  psx.bus.write32(0x1f8010c8, (1 << 24) | (1 << 28) | 1);
  assert.equal(psx.spu.ram[0x1000], 0x44);
  assert.equal(psx.spu.ram[0x1004], 0x88);
});

test('timers count, hit target and raise IRQ', () => {
  const timers = new Timers();
  let fired = -1;
  timers.onIrq = (i) => { fired = i; };
  timers.write(0x20 + 8, 2, 100);
  timers.write(0x20 + 4, 2, (1 << 3) | (1 << 4) | (1 << 6));
  timers.tick(150);
  assert.equal(fired, 2);
  assert.equal(timers.timers[2].counter, 50);
});

test('sio0 pad poll returns button state', () => {
  const sio = new Sio0();
  sio.pad.press(PAD_BUTTONS.CROSS);
  sio.pad.press(PAD_BUTTONS.UP);
  sio.write(10, 2, 0x1002);
  const exchange = (b) => {
    sio.write(0, 1, b);
    return sio.read(0, 1);
  };
  assert.equal(exchange(0x01), 0xff);
  assert.equal(exchange(0x42), 0x41);
  assert.equal(exchange(0x00), 0x5a);
  const lo = exchange(0x00);
  const hi = exchange(0x00);
  assert.equal(lo & PAD_BUTTONS.UP, 0);
  assert.equal(hi & (PAD_BUTTONS.CROSS >> 8), 0);
});

test('sio0 memory card write then read frame', () => {
  const sio = new Sio0();
  sio.write(10, 2, 0x1002);
  const exchange = (b) => {
    sio.write(0, 1, b);
    return sio.read(0, 1);
  };
  const data = new Uint8Array(128);
  for (let i = 0; i < 128; i++) data[i] = (i * 7) & 0xff;
  let checksum = 0x00 ^ 0x05;
  for (const b of data) checksum ^= b;
  exchange(0x81);
  exchange(0x57);
  exchange(0x00);
  exchange(0x00);
  exchange(0x05);
  for (const b of data) exchange(b);
  exchange(checksum);
  exchange(0x00);
  exchange(0x00);
  assert.equal(exchange(0x00), 0x47);
  sio.write(10, 2, 0x1000);
  sio.write(10, 2, 0x1002);
  exchange(0x81);
  exchange(0x52);
  exchange(0x00);
  exchange(0x00);
  exchange(0x05);
  assert.equal(exchange(0x00), 0x5c);
  assert.equal(exchange(0x00), 0x5d);
  exchange(0x00);
  exchange(0x00);
  assert.equal(exchange(0x00), data[0]);
  assert.equal(exchange(0x00), data[1]);
});

test('psx loads PS-X EXE and runs a frame with vblank IRQ', () => {
  const psx = new Psx();
  const prog = assemble(`
    li $t0, 0
  loop:
    addiu $t0, $t0, 1
    j loop
    nop
  `, 0x80010000);
  const header = makeExeHeader({
    entry: 0x80010000,
    loadAddr: 0x80010000,
    loadSize: prog.bytes.length,
  });
  const exe = new Uint8Array(2048 + prog.bytes.length);
  exe.set(header, 0);
  exe.set(prog.bytes, 2048);
  const info = psx.loadExe(exe);
  assert.equal(info.entry, 0x80010000);
  psx.bus.write32(0x1f801074, 1 << IRQ.VBLANK);
  const frame = psx.runFrame();
  assert.equal(frame.frame, 1);
  assert.ok(psx.cpu.regs[8] > 1000);
  assert.equal(psx.bus.iStat & (1 << IRQ.VBLANK), 1 << IRQ.VBLANK);
  assert.equal(frame.audio.length, 735 * 2);
});

test('savestate roundtrip restores cpu, ram and vram', () => {
  const psx = runAsm(`
    li $t0, 4242
    li $t3, 0x80020000
    sw $t0, 0($t3)
  halt:
    j halt
    nop
  `, 100);
  gp0(psx.gpu, [0x02ffffff, vertex(0, 0), (4 << 16) | 16]);
  const state = psx.saveState();
  psx.cpu.regs[8] = 1;
  psx.bus.write32(0x80020000, 0);
  psx.gpu.vram.fill(0);
  psx.loadState(state);
  assert.equal(psx.cpu.regs[8], 4242);
  assert.equal(psx.bus.read32(0x80020000), 4242);
  assert.notEqual(psx.gpu.vramPixel(2, 2), 0);
  const corrupted = new Uint8Array(state);
  corrupted[100] ^= 0xff;
  assert.throws(() => psx.loadState(corrupted), /checksum/);
});

test('cpu COP2 instructions move data through GTE', () => {
  const psx = runAsm(`
    li $t0, 0x000a000a
    mtc2 $t0, $12
    li $t0, 0x0000000a
    mtc2 $t0, $13
    li $t0, 0x000a0000
    mtc2 $t0, $14
    nclip
    mfc2 $t1, $24
    nop
  halt:
    j halt
    nop
  `, 100);
  assert.notEqual(psx.cpu.regs[9], 0);
});
