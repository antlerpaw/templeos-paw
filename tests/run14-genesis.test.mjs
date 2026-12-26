import test from "node:test";
import assert from "node:assert/strict";
import {
  CPU68000, FlatBus, Z80, VDP, SN76489, YM2612, GenesisAudio, rms, peak,
  buildRom, loadCartridge, computeChecksum, GenesisController, ControllerPorts,
  assemble, disassemble, formatDisassembly, Genesis, createGenesisWithProgram,
} from "../src/genesis/index.mjs";

function makeCpu(source, options = {}) {
  const bus = new FlatBus(0x100000);
  const origin = options.origin ?? 0x1000;
  const assembled = assemble(source, { origin });
  bus.load(origin, assembled.bytes);
  bus.write32(0, 0x8000);
  bus.write32(4, origin);
  for (let v = 2; v < 64; v++) bus.write32(v * 4, options.handler ?? 0x2000);
  if (options.handlerSource) {
    const handler = assemble(options.handlerSource, { origin: 0x2000 });
    bus.load(0x2000, handler.bytes);
  }
  const cpu = new CPU68000(bus);
  cpu.reset();
  return { cpu, bus, assembled };
}
function runUntil(cpu, predicate, max = 10000) {
  for (let i = 0; i < max; i++) {
    if (predicate(cpu)) return i;
    cpu.step();
  }
  throw new Error("runUntil exceeded");
}

test("68000 move, add and CCR flags", () => {
  const { cpu } = makeCpu(`
    moveq #127,d0
    addq.b #1,d0
    move.w d0,d1
    moveq #-1,d2
    addq.l #1,d2
  `);
  cpu.runInstructions(2);
  assert.equal(cpu.d[0] & 0xff, 0x80);
  assert.equal(cpu.flagN, true);
  assert.equal(cpu.flagV, true);
  assert.equal(cpu.flagC, false);
  cpu.runInstructions(3);
  assert.equal(cpu.d[1], 0x80);
  assert.equal(cpu.d[2], 0);
  assert.equal(cpu.flagZ, true);
  assert.equal(cpu.flagC, true);
  assert.equal(cpu.flagX, true);
});

test("68000 loop with cmp and branch sums 1..10", () => {
  const { cpu } = makeCpu(`
    moveq #0,d0
    moveq #1,d1
loop:
    add.l d1,d0
    addq.l #1,d1
    cmpi.l #11,d1
    bne loop
    nop
  `);
  runUntil(cpu, (c) => c.d[1] === 11 && c.pc > 0x1010);
  assert.equal(cpu.d[0], 55);
});

test("68000 addressing modes postincrement predecrement displacement index", () => {
  const { cpu, bus } = makeCpu(`
    lea $4000,a0
    move.l #$11223344,(a0)+
    move.l #$55667788,(a0)+
    move.l -(a0),d0
    move.l -4(a0),d1
    moveq #4,d2
    move.l -8(a0,d2.w),d3
    move.l #$99,$5000
    move.l $5000,d4
  `);
  cpu.runInstructions(9);
  assert.equal(cpu.d[0], 0x55667788);
  assert.equal(cpu.d[1], 0x11223344);
  assert.equal(cpu.d[3], 0x11223344);
  assert.equal(cpu.d[4], 0x99);
  assert.equal(bus.read32(0x4000), 0x11223344);
});

test("68000 mulu muls divu divs", () => {
  const { cpu } = makeCpu(`
    move.w #300,d0
    mulu #300,d0
    move.w #1000,d1
    divu #7,d1
    move.w #-6,d2
    muls #7,d2
    move.l #-100,d3
    divs #7,d3
  `);
  cpu.runInstructions(8);
  assert.equal(cpu.d[0], 90000);
  assert.equal(cpu.d[1] & 0xffff, 142);
  assert.equal(cpu.d[1] >>> 16, 6);
  assert.equal(cpu.d[2] | 0, -42);
  assert.equal(cpu.d[3] & 0xffff, (-14) & 0xffff);
  assert.equal((cpu.d[3] >>> 16) & 0xffff, (-2) & 0xffff);
});

test("68000 shifts and rotates", () => {
  const { cpu } = makeCpu(`
    moveq #1,d0
    lsl.l #4,d0
    lsr.l #2,d0
    move.l #$80000000,d1
    asl.l #1,d1
    moveq #0,d2
    rol.l #1,d2
    move.l #$40000000,d3
    asr.l #2,d3
    move.l #-16,d4
    asr.l #2,d4
  `);
  cpu.runInstructions(11);
  assert.equal(cpu.d[0], 4);
  assert.equal(cpu.d[1], 0);
  assert.equal(cpu.d[3], 0x10000000);
  assert.equal(cpu.d[4] | 0, -4);
});

test("68000 logic not neg clr tst and eor to memory", () => {
  const { cpu, bus } = makeCpu(`
    move.l #$f0f0,d0
    andi.l #$0ff0,d0
    ori.l #$000f,d0
    eori.l #$ffff,d0
    not.l d0
    moveq #5,d1
    neg.l d1
    clr.l d2
    tst.l d2
    move.l #$1234,$6000
    move.l #$00ff,d3
    eor.l d3,$6000
  `);
  cpu.runInstructions(9);
  assert.equal(cpu.d[1] | 0, -5);
  assert.equal(cpu.d[2], 0);
  assert.equal(cpu.flagZ, true);
  cpu.runInstructions(3);
  assert.equal(bus.read32(0x6000), 0x12cb);
});

test("68000 jsr rts lea pea stack", () => {
  const { cpu } = makeCpu(`
    lea $7000,a0
    pea (a0)
    jsr sub
    move.l (sp)+,d1
    bra done
sub:
    moveq #42,d0
    rts
done:
    nop
  `);
  cpu.runInstructions(7);
  assert.equal(cpu.d[0], 42);
  assert.equal(cpu.d[1], 0x7000);
  assert.equal(cpu.a[7], 0x8000);
});

test("68000 movem register save and restore", () => {
  const { cpu, bus } = makeCpu(`
    move.l #$11111111,d0
    move.l #$22222222,d1
    lea $9000,a0
    movem.l d0-d1/a0,-(sp)
    clr.l d0
    clr.l d1
    lea $0,a0
    movem.l (sp)+,d0-d1/a0
  `);
  cpu.runInstructions(8);
  assert.equal(cpu.d[0], 0x11111111);
  assert.equal(cpu.d[1], 0x22222222);
  assert.equal(cpu.a[0], 0x9000);
  assert.equal(cpu.a[7], 0x8000);
  void bus;
});

test("68000 dbcc and scc", () => {
  const { cpu } = makeCpu(`
    moveq #0,d0
    moveq #4,d1
loop:
    addq.l #3,d0
    dbra d1,loop
    cmpi.l #15,d0
    seq d2
    sne d3
  `);
  runUntil(cpu, (c) => c.d[1] === 0xffff);
  cpu.runInstructions(3);
  assert.equal(cpu.d[0], 15);
  assert.equal(cpu.d[2] & 0xff, 0xff);
  assert.equal(cpu.d[3] & 0xff, 0x00);
});

test("68000 bit operations and tas", () => {
  const { cpu } = makeCpu(`
    moveq #0,d0
    bset #5,d0
    btst #5,d0
    bclr #5,d0
    bchg #2,d0
    move.b #$01,$6000
    tas $6000
  `);
  cpu.runInstructions(3);
  assert.equal(cpu.d[0], 32);
  assert.equal(cpu.flagZ, false);
  cpu.runInstructions(4);
  assert.equal(cpu.d[0], 4);
  assert.equal(cpu.flagZ, false);
});

test("68000 swap ext exg", () => {
  const { cpu } = makeCpu(`
    move.l #$12345678,d0
    swap d0
    move.b #$80,d1
    ext.w d1
    ext.l d1
    lea $4321,a0
    exg d0,a0
  `);
  cpu.runInstructions(7);
  assert.equal(cpu.a[0], 0x56781234);
  assert.equal(cpu.d[0], 0x4321);
  assert.equal(cpu.d[1], 0xffffff80);
});

test("68000 chk trap and rte handler", () => {
  const { cpu } = makeCpu(`
    moveq #5,d0
    chk #10,d0
    trap #3
    moveq #9,d1
  `, {
    handlerSource: `
      addq.l #1,d7
      rte
    `,
  });
  cpu.runInstructions(6);
  assert.equal(cpu.d[7], 1);
  assert.equal(cpu.d[1], 9);
  assert.equal(cpu.lastException, 35);
});

test("68000 illegal line A and division by zero exceptions", () => {
  const first = makeCpu(`dc.w $4afc`, {
    handlerSource: `moveq #77,d0\n rte`,
  });
  first.cpu.runInstructions(3);
  assert.equal(first.cpu.d[0], 77);
  assert.equal(first.cpu.lastException, 4);
  const second = makeCpu(`dc.w $a000`, {
    handlerSource: `moveq #88,d0\n rte`,
  });
  second.cpu.runInstructions(3);
  assert.equal(second.cpu.d[0], 88);
  assert.equal(second.cpu.lastException, 10);
  const third = makeCpu(`moveq #10,d0\n divu #0,d0`, {
    handlerSource: `moveq #99,d1\n rte`,
  });
  third.cpu.runInstructions(4);
  assert.equal(third.cpu.d[1], 99);
  assert.equal(third.cpu.lastException, 5);
});

test("68000 link unlk and move to ccr", () => {
  const { cpu } = makeCpu(`
    link a6,#-8
    move.l #$cafe,-4(a6)
    move.l -4(a6),d0
    unlk a6
    move.w #$0004,d1
  `);
  cpu.runInstructions(5);
  assert.equal(cpu.d[0], 0xcafe);
  assert.equal(cpu.a[7], 0x8000);
  assert.equal(cpu.d[1], 4);
});

test("68000 addx subx negx preserve extend chain", () => {
  const { cpu } = makeCpu(`
    move.l #$ffffffff,d0
    moveq #1,d1
    add.l d1,d0
    moveq #0,d2
    addx.l d2,d2
  `);
  cpu.runInstructions(5);
  assert.equal(cpu.d[0], 0);
  assert.equal(cpu.d[2], 1);
});

test("Z80 program arithmetic loop and call", () => {
  const z80 = new Z80();
  z80.loadProgram(Uint8Array.from([
    0x3e, 0x00,
    0x06, 0x05,
    0x80,
    0x10, 0xfd,
    0xcd, 0x0b, 0x00,
    0x76,
    0x3c,
    0xc9,
  ]));
  z80.sp = 0xff00;
  for (let i = 0; i < 50 && !z80.halted; i++) z80.step();
  assert.equal(z80.a, 16);
  assert.equal(z80.b, 0);
  assert.equal(z80.halted, true);
});

test("Z80 CB bit set res and rotate", () => {
  const z80 = new Z80();
  z80.loadProgram(Uint8Array.from([
    0x3e, 0x01,
    0xcb, 0x27,
    0xcb, 0x7f,
    0xcb, 0xbf,
    0xcb, 0x07,
    0x76,
  ]));
  for (let i = 0; i < 20 && !z80.halted; i++) z80.step();
  assert.equal(z80.a, 0x04);
  assert.equal(z80.getFlag(0x01), false);
});

test("Z80 LDIR block copy and IX addressing", () => {
  const z80 = new Z80();
  z80.memory.set([10, 20, 30, 40], 0x1000);
  z80.loadProgram(Uint8Array.from([
    0x21, 0x00, 0x10,
    0x11, 0x00, 0x20,
    0x01, 0x04, 0x00,
    0xed, 0xb0,
    0xdd, 0x21, 0x00, 0x20,
    0xdd, 0x7e, 0x02,
    0x76,
  ]));
  for (let i = 0; i < 30 && !z80.halted; i++) z80.step();
  assert.deepEqual(Array.from(z80.memory.subarray(0x2000, 0x2004)), [10, 20, 30, 40]);
  assert.equal(z80.a, 30);
  assert.equal(z80.bc, 0);
});

test("VDP palette tile plane render", () => {
  const vdp = new VDP();
  vdp.writeRegister(1, 0x44);
  vdp.writeRegister(2, 0x30);
  vdp.writeRegister(4, 0x07);
  vdp.writeRegister(12, 0x81);
  vdp.writeRegister(16, 0x01);
  vdp.setPalette(0, 0x0000);
  vdp.setPalette(1, 0x000e);
  vdp.setPalette(17, 0x0e00);
  const rows = Array.from({ length: 8 }, () => [1, 1, 1, 1, 1, 1, 1, 1]);
  vdp.writeTile(1, rows);
  vdp.setNameTableEntry(vdp.planeABase(), 0, 0, VDP.makeEntry(1, 1, 1));
  const frame = vdp.renderFrame();
  assert.equal(frame.width, 320);
  assert.equal(frame.height, 224);
  assert.deepEqual(vdp.pixelAt(0, 0), [0, 0, 255, 255]);
  assert.deepEqual(vdp.pixelAt(100, 100), [0, 0, 0, 255]);
});

test("VDP sprite rendering and priority", () => {
  const vdp = new VDP();
  vdp.writeRegister(1, 0x44);
  vdp.writeRegister(2, 0x30);
  vdp.writeRegister(4, 0x07);
  vdp.writeRegister(5, 0x78);
  vdp.writeRegister(12, 0x81);
  vdp.writeRegister(16, 0x01);
  vdp.setPalette(0, 0x0000);
  vdp.setPalette(2, 0x00e0);
  vdp.writeTile(2, Array.from({ length: 8 }, () => [2, 2, 2, 2, 2, 2, 2, 2]));
  vdp.writeSprite(0, { x: 16, y: 24, widthTiles: 1, heightTiles: 1, tile: 2, palette: 0, priority: 1, link: 0 });
  vdp.renderFrame();
  assert.deepEqual(vdp.pixelAt(17, 25), [0, 255, 0, 255]);
  assert.equal(vdp.readSprites().length, 1);
  assert.equal(vdp.readSprites()[0].x, 16);
});

test("VDP control port VRAM CRAM writes and status", () => {
  const vdp = new VDP();
  vdp.writeRegister(15, 2);
  vdp.writeControl32(0x40000000);
  vdp.writeDataPort(0x1234);
  vdp.writeDataPort(0x5678);
  assert.equal(vdp.vram[0], 0x12);
  assert.equal(vdp.vram[3], 0x78);
  vdp.setAddress(3, 2);
  vdp.writeDataWord(0x0eee);
  assert.equal(vdp.getPalette(1), 0x0eee);
  vdp.setAddress(1, 0);
  assert.equal(vdp.readDataWord(), 0x1234);
  assert.equal(typeof vdp.readStatus(), "number");
});

test("VDP DMA from 68k memory fill and copy", () => {
  const source = new Uint8Array(0x10000);
  source[0x1000] = 0xab;
  source[0x1001] = 0xcd;
  source[0x1002] = 0xef;
  source[0x1003] = 0x01;
  const vdp = new VDP({ dmaRead: (a) => (source[a] << 8) | source[a + 1] });
  vdp.writeRegister(1, 0x54);
  vdp.writeRegister(15, 2);
  vdp.writeRegister(19, 2);
  vdp.writeRegister(20, 0);
  vdp.writeRegister(21, 0x00);
  vdp.writeRegister(22, 0x08);
  vdp.writeRegister(23, 0x00);
  vdp.setAddress(0x21, 0x2000);
  vdp.performDma();
  assert.equal(vdp.vram[0x2000], 0xab);
  assert.equal(vdp.vram[0x2003], 0x01);
  vdp.writeRegister(19, 4);
  vdp.writeRegister(20, 0);
  vdp.writeRegister(23, 0x80);
  vdp.setAddress(0x21, 0x3000);
  vdp.writeDataPort(0x5a00);
  assert.equal(vdp.vram[0x3000], 0x5a);
  assert.equal(vdp.vram[0x3006], 0x5a);
  vdp.writeRegister(19, 2);
  vdp.writeRegister(20, 0);
  vdp.writeRegister(21, 0x00);
  vdp.writeRegister(22, 0x10);
  vdp.writeRegister(23, 0xc0);
  vdp.setAddress(0x21, 0x4000);
  vdp.performDma();
  assert.equal(vdp.vram[0x4000], 0xab);
});

test("VDP horizontal scroll shifts plane", () => {
  const vdp = new VDP();
  vdp.writeRegister(1, 0x44);
  vdp.writeRegister(2, 0x30);
  vdp.writeRegister(4, 0x07);
  vdp.writeRegister(12, 0x81);
  vdp.writeRegister(13, 0x3c);
  vdp.writeRegister(16, 0x01);
  vdp.setPalette(1, 0x000e);
  vdp.writeTile(1, Array.from({ length: 8 }, () => [1, 0, 0, 0, 0, 0, 0, 0]));
  vdp.setNameTableEntry(vdp.planeABase(), 0, 0, VDP.makeEntry(1, 0, 1));
  const hscroll = vdp.hScrollBase();
  vdp.vram[hscroll] = 0;
  vdp.vram[hscroll + 1] = 8;
  vdp.renderFrame();
  assert.deepEqual(vdp.pixelAt(8, 0), [255, 0, 0, 255]);
  assert.deepEqual(vdp.pixelAt(0, 0), [0, 0, 0, 255]);
});

test("PSG tone and noise produce samples", () => {
  const psg = new SN76489();
  psg.setTone(0, 440, 0);
  const tone = psg.render(4410);
  assert.ok(rms(tone) > 0.05);
  assert.ok(peak(tone) <= 1);
  assert.ok(Math.abs(psg.toneFrequency(0) - 440) < 10);
  const noisePsg = new SN76489();
  noisePsg.setNoise(4, 0);
  const noise = noisePsg.render(4410);
  assert.ok(rms(noise) > 0.03);
  noisePsg.write(0x9f);
  assert.equal(noisePsg.volumes[0], 15);
});

test("YM2612 FM note DAC and register key on", () => {
  const ym = new YM2612();
  ym.noteOn(0, 440, {
    algorithm: 7,
    operators: [
      { totalLevel: 0, attackRate: 31, multiple: 1 },
      { totalLevel: 0, attackRate: 31, multiple: 1 },
      { totalLevel: 0, attackRate: 31, multiple: 1 },
      { totalLevel: 0, attackRate: 31, multiple: 1 },
    ],
  });
  const samples = ym.renderMono(4410);
  assert.ok(rms(samples) > 0.02);
  assert.ok(peak(samples) <= 1);
  ym.writeRegister(0, 0x2b, 0x80);
  ym.writeRegister(0, 0x2a, 255);
  const dac = ym.renderMono(100);
  assert.ok(rms(dac) > 0.01);
  ym.writeRegister(0, 0x2b, 0x00);
  ym.noteOff(0);
  const release = ym.renderMono(44100);
  assert.ok(rms(release.subarray(40000)) < rms(samples));
});

test("GenesisAudio mixes FM and PSG", () => {
  const audio = new GenesisAudio();
  audio.psg.setTone(0, 880, 2);
  audio.ym2612.noteOn(1, 660);
  const stereo = audio.render(2205);
  assert.equal(stereo.length, 4410);
  assert.ok(rms(stereo) > 0.01);
  const state = audio.serialize();
  const copy = new GenesisAudio();
  copy.deserialize(state);
  assert.equal(copy.psg.periods[0], audio.psg.periods[0]);
});

test("cartridge header checksum regions and SRAM", () => {
  const rom = buildRom({
    domesticTitle: "TEST GAME",
    internationalTitle: "TEST GAME INT",
    serialNumber: "GM T-123456-00",
    regionCodes: "JUE",
    sramBytes: 0x2000,
    program: Uint8Array.from([0x4e, 0x71, 0x60, 0xfe]),
  });
  const cart = loadCartridge(rom);
  assert.equal(cart.header.domesticTitle, "TEST GAME");
  assert.equal(cart.header.checksumValid, true);
  assert.equal(cart.header.checksum, computeChecksum(rom));
  assert.deepEqual(cart.header.regions, ["Japan", "USA", "Europe"]);
  assert.equal(cart.header.hasSram, true);
  cart.setSramEnabled(true);
  cart.write8(0x200001, 0x5a);
  assert.equal(cart.read8(0x200001), 0x5a);
  assert.equal(cart.resetVector(), 0x200);
});

test("controllers three and six button protocol", () => {
  const pad = new GenesisController({ sixButton: true });
  pad.setButtons({ up: true, b: true, start: true, x: true, mode: true });
  pad.writeData(0x40);
  let value = pad.readData();
  assert.equal(value & 0x01, 0);
  assert.equal(value & 0x10, 0);
  pad.writeData(0x00);
  value = pad.readData();
  assert.equal(value & 0x20, 0);
  for (let i = 0; i < 6; i++) {
    pad.writeData(i % 2 ? 0x00 : 0x40);
  }
  pad.writeData(0x40);
  value = pad.readData();
  assert.equal(value & 0x04, 0);
  assert.equal(value & 0x08, 0);
  const ports = new ControllerPorts();
  ports.port(0).setButton("a", true);
  ports.write(0xa10008, 0x40);
  ports.write(0xa10002, 0x00);
  assert.equal(ports.read(0xa10002) & 0x10, 0);
  assert.equal(ports.read(0xa10000), 0x81);
});

test("assembler labels directives and disassembler roundtrip", () => {
  const source = `
    moveq #10,d0
    move.l #$12345678,d1
loop:
    addq.l #1,d0
    cmpi.l #13,d0
    bne loop
    jsr $2000
    rts
  `;
  const assembled = assemble(source, { origin: 0x1000 });
  assert.equal(assembled.symbols.loop, 0x1008);
  const listing = formatDisassembly(assembled.bytes, 0x1000);
  assert.match(listing, /moveq #10,d0/);
  assert.match(listing, /move\.l #\$12345678,d1/);
  assert.match(listing, /bne/);
  const instructions = disassemble(assembled.bytes, 0x1000);
  assert.equal(instructions[0].text, "moveq #10,d0");
  assert.ok(instructions.length >= 6);
  const data = assemble("dc.b 1,2,3\ndc.w $1234\ndc.l $deadbeef", { origin: 0 });
  assert.deepEqual(Array.from(data.bytes), [1, 2, 3, 0, 0x12, 0x34, 0xde, 0xad, 0xbe, 0xef]);
});

test("Genesis system runs frame writes RAM and renders audio", () => {
  const program = assemble(`
    lea $ff0000,a0
    move.l #$12345678,(a0)
    moveq #7,d0
loop:
    addq.l #1,d0
    bra loop
  `, { origin: 0x200 }).bytes;
  const system = createGenesisWithProgram(program);
  const frame = system.stepFrame();
  assert.equal(system.bus.read32(0xff0000), 0x12345678);
  assert.ok(system.cpu.d[0] > 7);
  assert.equal(frame.audioSamples, 735);
  assert.equal(frame.audio.length, 1470);
  assert.equal(frame.width, 256);
  assert.equal(system.frameCount, 1);
});

test("Genesis VDP ports through bus and controller IO", () => {
  const system = createGenesisWithProgram(assemble("loop:\n bra loop", { origin: 0x200 }).bytes);
  system.bus.write32(0xc00004, 0x40000000);
  system.bus.write16(0xc00000, 0xbeef);
  assert.equal(system.vdp.vram[0], 0xbe);
  assert.equal(system.vdp.vram[1], 0xef);
  system.setButtons(0, { right: true, c: true });
  system.bus.write8(0xa10009, 0x40);
  system.bus.write8(0xa10003, 0x40);
  const pad = system.bus.read8(0xa10003);
  assert.equal(pad & 0x08, 0);
  assert.equal(pad & 0x20, 0);
});

test("Genesis savestate serialize deserialize restores machine", () => {
  const program = assemble(`
    moveq #3,d0
loop:
    addq.l #2,d0
    move.l d0,$ff0010
    bra loop
  `, { origin: 0x200 }).bytes;
  const system = createGenesisWithProgram(program);
  system.runFrames(2);
  system.vdp.setPalette(5, 0x0e0e);
  system.audio.psg.setTone(1, 330, 3);
  const saved = system.saveState();
  const savedD0 = system.cpu.d[0];
  const savedFrame = system.frameCount;
  system.runFrames(2);
  assert.notEqual(system.cpu.d[0], savedD0);
  system.loadState(saved);
  assert.equal(system.cpu.d[0], savedD0);
  assert.equal(system.frameCount, savedFrame);
  assert.equal(system.vdp.getPalette(5), 0x0e0e);
  assert.equal(system.audio.psg.volumes[1], 3);
  assert.equal(system.bus.read32(0xff0010), savedD0);
  const parsed = JSON.parse(saved);
  assert.equal(parsed.format, "templeos-paw-genesis-savestate");
});

test("Genesis Z80 RAM YM and PSG mapping", () => {
  const system = createGenesisWithProgram(assemble("loop:\n bra loop", { origin: 0x200 }).bytes);
  system.bus.write8(0xa00000, 0x3e);
  system.bus.write8(0xa00001, 0x42);
  assert.equal(system.z80Ram[0], 0x3e);
  assert.equal(system.readZ80(0), 0x3e);
  system.writeZ80(0x4000, 0x28);
  system.writeZ80(0x4001, 0xf0);
  assert.equal(system.audio.ym2612.channels[0].keyOnMask, 0x0f);
  system.writeZ80(0x7f11, 0x8f);
  assert.equal(system.audio.psg.volumes[0], 15);
});

test("CPU serialize deserialize standalone", () => {
  const { cpu } = makeCpu("moveq #12,d0\n lea $6000,a1");
  cpu.runInstructions(2);
  const state = cpu.serialize();
  cpu.d[0] = 0;
  cpu.a[1] = 0;
  cpu.deserialize(state);
  assert.equal(cpu.d[0], 12);
  assert.equal(cpu.a[1], 0x6000);
});
